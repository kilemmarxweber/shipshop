import { NextResponse } from "next/server";
import { z } from "zod";
import { isInsufficientFunds } from "@/lib/checkout";
import { DeliveryError } from "@/lib/delivery/error";
import { getSession } from "@/lib/session";
import { cancelRun, issueRunState, loadIssue, offerRun, payRun } from "@/lib/shipments/issue-run";
import { canStaffShop } from "@/lib/shop-access";

type Params = { params: Promise<{ id: string; issueId: string }> };

const schema = z.discriminatedUnion("action", [
  /** Le montant affiché au client : il ne paie jamais un autre prix. */
  z.object({
    action: z.literal("pay"),
    addressId: z.string().min(1).max(80).nullish(),
    cents: z.number().int().min(0),
    currency: z.string().min(2).max(5),
  }),
  z.object({ action: z.literal("cancel") }),
  /** Boutique : livrer l'article à nouveau, aux frais du client. */
  z.object({ action: z.literal("offer") }),
]);

function failure(error: unknown) {
  if (error instanceof DeliveryError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  if (isInsufficientFunds(error)) {
    return NextResponse.json(
      {
        error: "Solde insuffisant : rechargez votre portefeuille, puis payez la course.",
        code: "INSUFFICIENT_FUNDS",
        needed: error.needed ?? 0,
        balance: error.balance ?? 0,
      },
      { status: 402 },
    );
  }
  console.error("[issue run]", error);
  return NextResponse.json({ error: "Opération impossible pour le moment. Rien n’a été débité." }, { status: 500 });
}

/** Le client du signalement, ou sa boutique ; même réponse pour tous les autres. */
async function open(params: Params["params"]) {
  const session = await getSession();
  if (!session) throw new DeliveryError("Non authentifié", 401);
  const { id, issueId } = await params;
  const issue = await loadIssue(id, issueId);
  const buyer = issue.buyerId === session.user.id;
  if (!buyer && !(await canStaffShop(session.user.id, issue.shopId, "orders.manage"))) {
    throw new DeliveryError("Signalement introuvable", 404);
  }
  return { issue, userId: session.user.id, viewer: buyer ? ("BUYER" as const) : ("SHOP" as const) };
}

/** Où en est la course, et ce que le client peut payer (prix, livreur, adresse). */
export async function GET(req: Request, { params }: Params) {
  try {
    const { issue, viewer } = await open(params);
    return NextResponse.json(await issueRunState(issue, viewer, new URL(req.url).searchParams.get("addressId")));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { issue, userId, viewer } = await open(params);
    const body = schema.parse(await req.json());
    if ((body.action === "offer") !== (viewer === "SHOP")) {
      throw new DeliveryError(viewer === "SHOP" ? "Réservé au client" : "Réservé à la boutique", 403);
    }
    if (body.action === "offer") await offerRun(issue, userId);
    else if (body.action === "cancel") await cancelRun(issue, userId);
    else await payRun(issue, { userId, addressId: body.addressId, expectedCents: body.cents, currency: body.currency });
    return NextResponse.json(await issueRunState(await loadIssue(issue.orderId, issue.id), viewer));
  } catch (error) {
    return failure(error);
  }
}
