/**
 * ShipDeal 2.0 — helpers HTTP communs aux routes de précommande.
 */
import { NextResponse } from "next/server";
import type { z } from "zod";
import { isInsufficientFunds } from "@/lib/checkout";
import { isUniqueConflict } from "@/lib/payments/idempotent-op";
import { prisma, withDbRetry } from "@/lib/prisma";
import { assertCanManageShop } from "@/lib/shop-access";

type CodedError = Error & { code: string; status?: number };

function isCodedError(error: unknown): error is CodedError & { status: number } {
  return (
    error instanceof Error &&
    typeof (error as CodedError).code === "string" &&
    typeof (error as CodedError).status === "number"
  );
}

/**
 * Traduit une erreur métier en réponse JSON. Les erreurs inattendues sont
 * journalisées et renvoient un message générique (jamais le détail interne).
 */
export function preorderErrorResponse(error: unknown, tag: string, fallback: string) {
  if (isInsufficientFunds(error)) {
    return NextResponse.json(
      { error: error.message, code: "INSUFFICIENT_FUNDS" },
      { status: 402 },
    );
  }
  if (isUniqueConflict(error)) {
    return NextResponse.json(
      { error: "Opération déjà enregistrée", code: "CONFLICT" },
      { status: 409 },
    );
  }
  if (isCodedError(error)) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error(`[shipdeal-preorder] ${tag}`, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function readJson<T extends z.ZodType>(
  req: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "JSON invalide" }, { status: 400 }),
    };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Données invalides", issues: parsed.error.issues.slice(0, 5) },
        { status: 400 },
      ),
    };
  }
  return { ok: true, data: parsed.data };
}

/**
 * Boutiques gérées : celle demandée (propriétaire ou plateforme), sinon
 * toutes celles dont l'utilisateur est propriétaire.
 */
export async function resolveSellerShopIds(
  userId: string,
  shopId: string | null | undefined,
): Promise<{ ok: true; shopIds: string[]; isPlatform: boolean } | { ok: false; response: NextResponse }> {
  if (shopId) {
    const access = await assertCanManageShop(userId, shopId);
    if (!access.ok) return { ok: false, response: forbidden(access.status) };
    return { ok: true, shopIds: [shopId], isPlatform: access.isPlatform };
  }
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({ where: { ownerUserId: userId }, select: { id: true } }),
  );
  return { ok: true, shopIds: shops.map((s) => s.id), isPlatform: false };
}

export function unauthorized() {
  return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
}

export function forbidden(status: 403 | 404 = 403) {
  return NextResponse.json(
    { error: status === 404 ? "Boutique introuvable" : "Accès refusé" },
    { status },
  );
}
