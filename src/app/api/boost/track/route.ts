import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";

/**
 * Stats ShipBoost : vues / clics des produits sponsorisés du fil.
 * Le client dédoublonne par session (1 vue + 1 clic max par produit) ;
 * ici on plafonne le lot et on n'incrémente que des boosts encore actifs.
 */
const schema = z.object({
  events: z
    .array(
      z.object({
        productId: z.string().min(1).max(64),
        kind: z.enum(["view", "click"]),
      }),
    )
    .min(1)
    .max(30),
});

export async function POST(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "catalog",
    session,
  });
  if (blocked) return blocked;

  // sendBeacon envoie du text/plain : on lit le corps brut.
  const raw = await req.text().catch(() => "");
  let parsed: z.infer<typeof schema>;
  try {
    parsed = schema.parse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ error: "Événements invalides" }, { status: 400 });
  }

  const views = new Set<string>();
  const clicks = new Set<string>();
  for (const e of parsed.events) (e.kind === "view" ? views : clicks).add(e.productId);
  const ids = [...new Set([...views, ...clicks])];

  const now = new Date();
  const active = await withDbRetry(() =>
    prisma.shopBoost.findMany({
      where: { productId: { in: ids }, endsAt: { gt: now }, startsAt: { lte: now } },
      orderBy: { endsAt: "desc" },
      select: { id: true, productId: true, shop: { select: { ownerUserId: true } } },
    }),
  );
  // Un seul boost crédité par produit (le plus long) ; le vendeur ne se compte pas.
  const target = new Map<string, string>();
  for (const row of active) {
    if (session && row.shop.ownerUserId === session.user.id) continue;
    if (!target.has(row.productId)) target.set(row.productId, row.id);
  }

  await Promise.all(
    [...target.entries()].map(([productId, boostId]) =>
      withDbRetry(() =>
        prisma.shopBoost.update({
          where: { id: boostId },
          data: {
            ...(views.has(productId) ? { impressions: { increment: 1 } } : {}),
            ...(clicks.has(productId) ? { clicks: { increment: 1 } } : {}),
          },
        }),
      ).catch(() => null),
    ),
  );

  return NextResponse.json({ ok: true, counted: target.size });
}
