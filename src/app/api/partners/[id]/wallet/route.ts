import { NextResponse } from "next/server";
import { companyWallet } from "@/lib/company-wallet/read";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

/** GET — portefeuille de la société : solde, gains à venir, droit de retrait. */
export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    const [wallet, user] = await Promise.all([
      companyWallet(id),
      withDbRetry(() =>
        prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }),
      ),
    ]);
    const canWithdraw = access.memberRole === "owner";
    return NextResponse.json({
      company: { id, name: access.company.legalName },
      canWithdraw,
      /** Numéro proposé par défaut au responsable. */
      phone: canWithdraw
        ? (reachablePhone(access.company.phone) ?? reachablePhone(user?.phone))
        : null,
      ...wallet,
    });
  });
}
