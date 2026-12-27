import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { withdrawFromCompany } from "@/lib/company-wallet/withdraw";
import { idempotencyFrom } from "@/lib/payments/ledger";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { MIN_CASH_MOVE_CENTS } from "@/lib/platform-fees";
import { refusePendingPasswordChange } from "@/lib/security/money-access";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  amountCents: z.number().int().min(MIN_CASH_MOVE_CENTS, "Minimum 5"),
  // L'opérateur n'envoie que ces deux devises.
  currency: z.enum(["USD", "CDF"], "Retrait en dollars ou en francs congolais seulement"),
  provider: z.enum(["MPESA", "ORANGE", "AIRTEL"]),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s]{9,20}$/, "Numéro Mobile Money invalide"),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

/** POST — retrait vers Mobile Money, par le responsable principal seulement. */
function handlePOST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const pending = await refusePendingPasswordChange(userId);
    if (pending) return pending;
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    if (access.memberRole !== "owner") {
      return jsonError(
        403,
        "Seul le responsable principal peut retirer l'argent de la société",
        "OWNER_ONLY",
      );
    }
    const body = schema.parse(await readJson(req));
    let key: string;
    try {
      key = idempotencyFrom(req, body.idempotencyKey);
    } catch {
      return jsonError(400, "Clé d'idempotence manquante", "INVALID");
    }
    const result = await withdrawFromCompany({
      companyId: id,
      userId,
      amountCents: body.amountCents,
      currency: body.currency,
      provider: body.provider,
      phone: body.phone,
      key,
    });
    if (result.payout) after(result.payout);
    return NextResponse.json(result.body, { status: result.status });
  });
}

export const POST = withWalletPin(["partner.withdraw"], handlePOST);
