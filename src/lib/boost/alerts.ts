/**
 * Alertes vendeur ShipBoost, sans excès :
 *  - au plus UNE alerte par campagne et par passage du job ;
 *  - un palier sauté (ex. 25 % et 50 % atteints entre deux passages) n'envoie
 *    que le plus haut ; chaque alerte n'est envoyée qu'une fois (bits + dedupeKey) ;
 *  - push seulement pour 50 %, objectif atteint, retard, suspension et fin
 *    (rapport prêt) ; le reste va dans la cloche uniquement ;
 *  - la limite quotidienne du moteur de notifications s'applique (priorité « low »).
 */
import { prisma } from "@/lib/prisma";
import type { BoostConfig } from "@/lib/boost/config";
import { pacingFor } from "@/lib/boost/engine";
import { boostTargetLabel } from "@/lib/boost/geo";
import { enqueueNotificationSafe } from "@/lib/notify/engine";

export const ALERT = {
  ACTIVATED: 1,
  FIRST: 2,
  P25: 4,
  P50: 8,
  P75: 16,
  GOAL: 32,
  BUDGET_LOW: 64,
  BEHIND: 128,
  ENDED: 256,
  SUSPENDED: 512,
} as const;

type AlertKey = keyof typeof ALERT;

export type AlertDecision = { key: AlertKey; skip: number } | null;

/** Alerte à envoyer maintenant (pure, testée). `skip` = bits marqués sans envoi. */
export function nextAlert(input: {
  sent: number;
  status: string;
  statusReason: string | null;
  impressions: number;
  progress: number;
  elapsed: number;
  behind: boolean;
  hasReport: boolean;
}): AlertDecision {
  const has = (k: AlertKey) => (input.sent & ALERT[k]) !== 0;
  if (input.status === "COMPLETED") {
    if (has("ENDED") || !input.hasReport) return null;
    // La fin résume tout : les paliers manquants ne partent plus.
    const skip = ALERT.P25 | ALERT.P50 | ALERT.P75 | ALERT.BUDGET_LOW | ALERT.BEHIND | ALERT.FIRST;
    return { key: "ENDED", skip: input.progress >= 1 ? skip | ALERT.GOAL : skip };
  }
  if (input.status === "SUSPENDED") {
    return has("SUSPENDED") ? null : { key: "SUSPENDED", skip: 0 };
  }
  if (input.status !== "ACTIVE") return null;
  if (!has("ACTIVATED")) return { key: "ACTIVATED", skip: 0 };
  if (input.progress >= 1 && !has("GOAL")) {
    return { key: "GOAL", skip: ALERT.P25 | ALERT.P50 | ALERT.P75 | ALERT.FIRST };
  }
  if (input.progress >= 0.75 && !has("P75")) return { key: "P75", skip: ALERT.P25 | ALERT.P50 | ALERT.FIRST };
  if (input.progress >= 0.5 && !has("P50")) return { key: "P50", skip: ALERT.P25 | ALERT.FIRST };
  if (input.progress >= 0.25 && !has("P25")) return { key: "P25", skip: ALERT.FIRST };
  if (input.impressions > 0 && !has("FIRST")) return { key: "FIRST", skip: 0 };
  if (input.behind && input.elapsed >= 0.5 && !has("BEHIND")) return { key: "BEHIND", skip: 0 };
  if (input.elapsed >= 0.9 && !has("BUDGET_LOW")) return { key: "BUDGET_LOW", skip: 0 };
  return null;
}

const PUSH: ReadonlySet<AlertKey> = new Set(["P50", "GOAL", "BEHIND", "SUSPENDED", "ENDED"]);

function fmt(n: number) {
  return new Intl.NumberFormat("fr-FR").format(n);
}

function message(key: AlertKey, c: { title: string; zone: string; impressions: number; goal: number }) {
  const progress = `${fmt(c.impressions)} / ${fmt(c.goal)} impressions`;
  switch (key) {
    case "ACTIVATED":
      return { title: "Boost activé", body: `« ${c.title} » est diffusé · ${c.zone}.` };
    case "FIRST":
      return { title: "Première diffusion", body: `« ${c.title} » a été vu pour la première fois.` };
    case "P25":
      return { title: "Boost : 25 % de l'objectif", body: `« ${c.title} » · ${progress}.` };
    case "P50":
      return { title: "Boost : moitié de l'objectif", body: `« ${c.title} » · ${progress}.` };
    case "P75":
      return { title: "Boost : 75 % de l'objectif", body: `« ${c.title} » · ${progress}.` };
    case "GOAL":
      return { title: "Objectif atteint 🎯", body: `« ${c.title} » a atteint ${fmt(c.goal)} impressions.` };
    case "BUDGET_LOW":
      return { title: "Boost bientôt terminé", body: `Il reste moins de 10 % du temps pour « ${c.title} ».` };
    case "BEHIND":
      return {
        title: "Boost en retard",
        body: `« ${c.title} » avance moins vite que prévu (${progress}). Élargir la zone peut aider.`,
      };
    case "SUSPENDED":
      return {
        title: "Boost suspendu",
        body: `« ${c.title} » n'est plus disponible : diffusion en pause jusqu'à son retour en stock.`,
      };
    case "ENDED":
      return { title: "Boost terminé · rapport prêt", body: `Résultats de « ${c.title} » : ${progress}.` };
  }
}

export async function sendBoostAlerts(now: Date, cfg: BoostConfig) {
  const rows = await prisma.shopBoost.findMany({
    where: {
      alertsSent: { lt: 1023 },
      OR: [
        { status: { in: ["ACTIVE", "SUSPENDED"] } },
        { status: "COMPLETED", endedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
      ],
    },
    include: {
      product: { select: { title: true, category: true } },
      shop: { select: { ownerUserId: true } },
      report: { select: { id: true } },
    },
    take: 500,
  });
  let sent = 0;
  for (const b of rows) {
    if (!b.shop.ownerUserId) continue;
    const pacing = pacingFor(
      { ...b, ownerUserId: b.shop.ownerUserId, category: b.product.category },
      now,
      cfg,
    );
    const decision = nextAlert({
      sent: b.alertsSent,
      status: b.status,
      statusReason: b.statusReason,
      impressions: b.impressions,
      progress: pacing.progress,
      elapsed: pacing.elapsed,
      behind: pacing.behind,
      hasReport: Boolean(b.report),
    });
    if (!decision) continue;
    const bits = b.alertsSent | ALERT[decision.key] | decision.skip;
    // Bit posé d'abord (garde) : deux workers ne peuvent pas envoyer deux fois.
    const claimed = await prisma.shopBoost.updateMany({
      where: { id: b.id, alertsSent: b.alertsSent },
      data: { alertsSent: bits },
    });
    if (claimed.count !== 1) continue;
    const text = message(decision.key, {
      title: b.product.title,
      zone: boostTargetLabel(b),
      impressions: b.impressions,
      goal: pacing.goal,
    });
    await enqueueNotificationSafe({
      userId: b.shop.ownerUserId,
      eventType: `boost.${decision.key.toLowerCase()}`,
      category: "orders",
      priority: decision.key === "SUSPENDED" ? "normal" : "low",
      title: text.title,
      body: text.body,
      href: `/seller/boost/${b.id}`,
      data: { boostId: b.id, productId: b.productId },
      dedupeKey: `boost:${b.id}:${decision.key}`,
      groupKey: `boost:${b.id}`,
      push: PUSH.has(decision.key),
    });
    sent += 1;
  }
  return { sent };
}
