import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isInsufficientFunds } from "@/lib/checkout";
import { auditFromRequest } from "@/lib/payments/ledger";
import { MAX_SIDE_CM, MAX_WEIGHT_GRAMS } from "@/lib/product-measures";
import { getSession } from "@/lib/session";
import { assignCourier, cancelDelivery, partnerReceive, requestDelivery, setPartner } from "@/lib/shipments/last-mile";
import { checkPickupCode, reportIssue } from "@/lib/shipments/pickup-check";
import { ISSUE_TYPES, ISSUE_WISHES, type IssueType, type IssueWish } from "@/lib/shipments/rules";
import {
  acceptQuote,
  confirmReceived,
  declineQuote,
  getShipment,
  handOver,
  markArrived,
  proposeQuote,
  refundByTeam,
  reportProblem,
  ShipmentError,
  withdrawQuote,
} from "@/lib/shipments/service";

type Params = { params: Promise<{ id: string }> };

const side = z.number().int().min(1, "Dimension invalide").max(MAX_SIDE_CM, "Dimension invalide").nullable().default(null);
const parcel = z.object({
  weightGrams: z
    .number("Indique le poids de chaque colis")
    .int()
    .min(1, "Le poids doit être supérieur à 0")
    .max(MAX_WEIGHT_GRAMS, "Poids trop élevé"),
  lengthCm: side,
  widthCm: side,
  heightCm: side,
});
const note = z.string().trim().max(300, "Texte trop long").nullable().default(null).transform((text) => text || null);

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("quote"),
    rateId: z.string().min(1),
    parcels: z.array(parcel).min(1, "Ajoute au moins un colis").max(20, "20 colis au maximum"),
    /** Seulement pour un tarif « sur devis ». */
    manualCents: z.number().int().min(1, "Montant invalide").max(100_000_000, "Montant trop élevé").nullable().default(null),
    /** Vers un autre pays, si le tarif n'a pas de douane fixée. */
    customsCents: z.number().int().min(0, "Douane invalide").max(100_000_000, "Douane trop élevée").nullable().default(null),
    feesCents: z.number().int().min(0, "Frais invalides").max(100_000_000, "Frais trop élevés").default(0),
    feesLabel: z.string().trim().max(80, "Nom des frais trop long").nullable().default(null),
    note,
  }),
  z.object({ action: z.literal("withdraw") }),
  z.object({ action: z.literal("accept"), quoteId: z.string().min(1), dueCents: z.number().int().min(1) }),
  z.object({ action: z.literal("decline"), quoteId: z.string().min(1), note }),
  z.object({
    action: z.literal("hand_over"),
    reference: z.string().trim().max(80).nullable().default(null).transform((text) => text || null),
    note,
  }),
  z.object({ action: z.literal("arrive"), note }),
  /** Équipe : partenaire de la ville d'arrivée ; null = retrait chez le transporteur. */
  z.object({ action: z.literal("set_partner"), partnerId: z.string().min(1).max(80).nullable() }),
  z.object({ action: z.literal("partner_receive"), note }),
  /** Le montant affiché au client : il ne paie jamais un autre prix. */
  z.object({
    action: z.literal("request_delivery"),
    cents: z.number().int().min(1),
    currency: z.string().min(2).max(5),
  }),
  z.object({ action: z.literal("cancel_delivery"), note }),
  z.object({ action: z.literal("assign_courier"), courierId: z.string().min(1).max(80) }),
  z.object({
    action: z.literal("problem"),
    late: z.boolean().default(false),
    note: z.string().trim().min(5, "Explique le problème en quelques mots").max(300, "Texte trop long"),
  }),
  /** Partenaire au point de retrait : QR scanné ou code saisi, montré par le client. */
  z.object({
    action: z.literal("check_code"),
    code: z.string().trim().max(60, "Code trop long").nullable().default(null),
    qrPayload: z.string().trim().max(500, "QR illisible").nullable().default(null),
  }),
  z.object({
    action: z.literal("report_issue"),
    type: z.enum(Object.keys(ISSUE_TYPES) as [IssueType, ...IssueType[]], "Choisissez le problème"),
    wish: z.enum(Object.keys(ISSUE_WISHES) as [IssueWish, ...IssueWish[]], "Remboursement ou échange ?"),
    note: z.string().trim().min(10, "Décrivez le problème en quelques mots (10 lettres au moins)").max(300, "Texte trop long"),
  }),
  z.object({ action: z.literal("receive") }),
  z.object({ action: z.literal("refund"), note: z.string().trim().min(5, "Motif trop court").max(300) }),
]);

function failure(error: unknown) {
  if (error instanceof ShipmentError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Données invalides" }, { status: 400 });
  }
  if (error instanceof SyntaxError) return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  if (isInsufficientFunds(error)) {
    return NextResponse.json(
      {
        error: "Solde insuffisant — rechargez votre portefeuille",
        code: "INSUFFICIENT_FUNDS",
        needed: error.needed ?? 0,
        balance: error.balance ?? 0,
      },
      { status: 402 },
    );
  }
  console.error("[shipments]", error);
  return NextResponse.json({ error: "Opération impossible pour le moment. Rien n’a été modifié." }, { status: 500 });
}

export async function GET(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    return NextResponse.json({ shipment: await getShipment(session.user.id, (await params).id) });
  } catch (error) {
    return failure(error);
  }
}

/** POST { action, … } — le droit et l'étape sont vérifiés par action (lib/shipments). */
async function handlePOST(req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const who = { id: (await params).id, userId: session.user.id, audit: auditFromRequest(req, session.user.id) };
  try {
    const body = schema.parse(await req.json());
    // Les deux actions qui dépensent l'argent de l'acheteur : le transport et la livraison à domicile.
    if (body.action === "accept" || body.action === "request_delivery") {
      const pending = await refusePendingPasswordChange(session.user.id);
      if (pending) return pending;
    }
    const run = () => {
      switch (body.action) {
        case "quote":
          return proposeQuote(who, body);
        case "withdraw":
          return withdrawQuote(who);
        case "accept":
          return acceptQuote(who, body);
        case "decline":
          return declineQuote(who, body);
        case "hand_over":
          return handOver(who, { reference: body.reference, note: body.note });
        case "arrive":
          return markArrived(who, body);
        case "set_partner":
          return setPartner(who, body);
        case "partner_receive":
          return partnerReceive(who, body);
        case "request_delivery":
          return requestDelivery(who, body);
        case "cancel_delivery":
          return cancelDelivery(who, body);
        case "assign_courier":
          return assignCourier(who, body);
        case "problem":
          return reportProblem(who, body);
        case "check_code":
          return checkPickupCode(who, body);
        case "report_issue":
          return reportIssue(who, body);
        case "receive":
          return confirmReceived(who);
        case "refund":
          return refundByTeam(who, body);
      }
    };
    return NextResponse.json({ shipment: await run() });
  } catch (error) {
    return failure(error);
  }
}

export const POST = withWalletPin(["shipment.pay"], handlePOST);
