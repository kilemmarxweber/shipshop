import assert from "node:assert/strict";
import { buildSeries, summarizeOrders, toUsdOrder, type OrderRow } from "./reports";

function order(status: string, cents: number, createdAt: Date, currency = "USD") {
  return toUsdOrder({
    id: `${status}-${createdAt.getTime()}`,
    status,
    productCents: cents,
    shippingCents: 0,
    protectionFeeCents: 0,
    saleFeeCents: 0,
    totalCents: cents,
    amountCents: cents,
    createdAt,
    product: { currency, priceCents: cents },
    shop: { fxCdfPerUsd: 2400, fxKwPerUsd: 1 },
  }) as unknown as OrderRow;
}

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
};

// Une commande en francs compte pour sa valeur en dollars.
assert.equal(summarizeOrders([order("DELIVERED", 2_400_000, daysAgo(1), "CDF")]).soldCents, 1000);

// « Tout » regroupe par mois et garde les ventes récentes (avant : coupé à 120 jours).
{
  const series = buildSeries(
    [order("DELIVERED", 500, daysAgo(400)), order("PICKED_UP", 700, new Date())],
    null,
    "all",
  );
  assert.ok(series.length >= 13 && series.length <= 15, String(series.length));
  assert.equal(series[0].revenueCents, 500);
  assert.equal(series.at(-1)!.revenueCents, 700);
}

// Par jour : aujourd'hui est la dernière barre, chaque statut dans sa part.
{
  const from = daysAgo(6);
  from.setHours(0, 0, 0, 0);
  const series = buildSeries(
    [order("DELIVERED", 100, new Date()), order("PAID", 200, new Date()), order("REFUNDED", 300, new Date())],
    from,
    "7d",
  );
  assert.equal(series.length, 7);
  const today = series.at(-1)!;
  assert.deepEqual([today.revenueCents, today.pendingCents, today.lostCents, today.orders], [100, 200, 300, 1]);
}

console.log("reports: ok");
