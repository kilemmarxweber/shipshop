import assert from "node:assert/strict";
import { dayRange, isByMonth, isOneDay, reportQuery } from "./day-filter";
import { shopFxRates, walletUsdCents } from "./money";
import {
  buildHourHeat,
  buildSeries,
  buildWeekdayHeat,
  reportRange,
  sellerNetCents,
  summarizeOrders,
  toUsdOrder,
  type OrderRow,
} from "./reports";

function order(
  status: string,
  cents: number,
  createdAt: Date,
  currency = "USD",
  fees: { sale?: number; creator?: number } = {},
) {
  return toUsdOrder({
    id: `${status}-${createdAt.getTime()}`,
    status,
    productCents: cents,
    shippingCents: 0,
    protectionFeeCents: 0,
    saleFeeCents: fees.sale ?? 0,
    creatorFeeCents: fees.creator ?? 0,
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

// Le gain du vendeur : sans la commission ni la part du promoteur, comme au paiement.
{
  const sales = [
    order("DELIVERED", 10_000, daysAgo(1), "USD", { sale: 500, creator: 800 }),
    order("PICKED_UP", 2_400_000, daysAgo(1), "CDF", { sale: 120_000, creator: 240_000 }),
    order("DELIVERED", 1000, daysAgo(1), "USD", { sale: 50 }), // vente sans promoteur
    order("PAID", 9000, daysAgo(1)), // pas encore remise : aucun gain
    order("REFUNDED", 7000, daysAgo(1), "USD", { sale: 350, creator: 700 }),
  ];
  assert.deepEqual(sales.slice(0, 3).map(sellerNetCents), [8700, 850, 950]);
  const summary = summarizeOrders(sales);
  assert.deepEqual(
    [summary.soldCents, summary.platformFeeCents, summary.creatorFeeCents, summary.vendorGainCents],
    [12_000, 600, 900, 10_500],
  );
  assert.equal(sellerNetCents(order("DELIVERED", 100, daysAgo(1), "USD", { sale: 80, creator: 80 })), 0);
}

// Le solde compte toutes les monnaies, en dollars au taux de la boutique.
{
  const shop = shopFxRates({ fxCdfPerUsd: 2400, fxKwPerUsd: 1 });
  assert.equal(walletUsdCents({ balanceCents: 0, usdCents: 0, cdfCents: 41_040_000 }, shop), 17_100);
  assert.equal(walletUsdCents({ balanceCents: 5000, usdCents: 5000, cdfCents: 240_000 }, shop), 5100);
  assert.equal(walletUsdCents({ balanceCents: 5000, usdCents: 5000 }, shop), 5000, "dollars comptés une fois");
  assert.equal(walletUsdCents({ cdfCents: 300_000 }, shopFxRates({ fxCdfPerUsd: 3000 })), 100, "taux de la boutique");
  assert.equal(walletUsdCents({ cdfCents: 240_000 }), 100, "sans boutique : taux par défaut");
  assert.equal(walletUsdCents({}, shop), 0);
}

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

// Un seul jour : de minuit à minuit chez l'utilisateur, quel que soit le serveur.
{
  const range = (query: string) => reportRange(new URLSearchParams(query));
  const kin = range("period=day&day=2026-12-29&tz=-60");
  assert.deepEqual(
    [kin.period, kin.label, kin.from?.toISOString(), kin.to?.toISOString()],
    ["day", "29 décembre 2026", "2026-12-28T23:00:00.000Z", "2026-12-29T23:00:00.000Z"],
  );
  assert.deepEqual(kin.created, { gte: kin.from, lt: kin.to });
  assert.equal(range("period=day&day=2026-12-29&tz=-120").from?.toISOString(), "2026-12-28T22:00:00.000Z");
  // Décalage absent ou absurde : celui de Kinshasa.
  assert.equal(range("period=day&day=2026-12-29").from?.toISOString(), kin.from?.toISOString());
  assert.equal(range("period=day&day=2026-12-29&tz=99999").from?.toISOString(), kin.from?.toISOString());
  // Date absente ou impossible : 30 jours, et la réponse le dit.
  for (const bad of ["", "2026-02-31", "2026-13-01", "29/12/2026", "2026-12-29T10:00"]) {
    assert.equal(range(`period=day&day=${encodeURIComponent(bad)}&tz=-60`).period, "30d", bad);
  }
  // Les anciennes périodes ne changent pas : pas de borne de fin.
  const week = range("period=7d");
  assert.deepEqual([week.period, week.label, week.to, week.created?.lt], ["7d", "7 jours", null, undefined]);
  assert.deepEqual([range("period=all").from, range("period=all").created], [null, undefined]);
  assert.equal(range("").period, "30d");

  // Heure par heure, bornes comprises et exclues.
  const at = (iso: string) => new Date(iso);
  const orders = [
    order("DELIVERED", 100, at("2026-12-28T23:00:00Z")), // 00h00 à Kinshasa
    order("PAID", 200, at("2026-12-29T08:59:59Z")), // 09h59
    order("PICKED_UP", 400, at("2026-12-29T22:59:59Z")), // 23h59
  ];
  const series = buildSeries(orders, kin.from, "day");
  assert.equal(series.length, 24);
  assert.deepEqual([series[0].label, series[0].revenueCents], ["00h", 100]);
  assert.deepEqual([series[9].label, series[9].pendingCents], ["09h", 200]);
  assert.deepEqual([series[23].label, series[23].revenueCents], ["23h", 400]);
  const heat = buildHourHeat(orders, kin.from);
  assert.deepEqual([heat[0].orders, heat[9].orders, heat[23].orders], [1, 0, 1]);
}

// Ce que l'écran demande est ce que le serveur lit.
{
  const now = new Date(2026, 11, 30, 1, 30);
  for (const filter of [
    { key: "today" },
    { key: "yesterday" },
    { key: "day", day: "2026-01-01" },
  ] as const) {
    const asked = dayRange(filter, now);
    const read = reportRange(new URLSearchParams(reportQuery(filter, now)));
    assert.deepEqual([read.period, read.from, read.to], ["day", asked.from, asked.to], filter.key);
  }
  assert.equal(reportQuery({ key: "90d" }, now), `period=90d&tz=${now.getTimezoneOffset()}`);
  assert.equal(reportRange(new URLSearchParams(reportQuery({ key: "90d" }, now))).tz, now.getTimezoneOffset());
}

// Heures et jours d'achat sur 7/30/90 jours : à l'heure de l'appareil, pas du serveur.
{
  const orders = [
    order("DELIVERED", 100, new Date("2026-12-27T23:30:00Z")), // lun. 28 à 00h30 à Kinshasa (dim. en UTC)
    order("PICKED_UP", 200, new Date("2026-12-29T13:05:00Z")), // mar. 14h05
    order("CANCELLED", 900, new Date("2026-12-29T13:10:00Z")), // non compté
  ];
  const kin = buildHourHeat(orders, null, -60);
  assert.equal(kin.length, 24, "toujours les 24 heures");
  assert.deepEqual(kin.map((h) => h.hour), Array.from({ length: 24 }, (_, i) => i));
  assert.deepEqual([kin[0].orders, kin[14].orders, kin[23].orders], [1, 1, 0]);
  const tokyo = buildHourHeat(orders, null, -540);
  assert.deepEqual([tokyo[8].orders, tokyo[22].orders], [1, 1]);
  const days = buildWeekdayHeat(orders, -60);
  assert.deepEqual(days.map((d) => [d.day, d.orders]).filter(([, n]) => n), [["Lun", 1], ["Mar", 1]]);
  // Sans décalage reçu : Kinshasa par défaut, quel que soit le fuseau du serveur.
  assert.equal(reportRange(new URLSearchParams("period=30d")).tz, -60);
}

// Période libre : mêmes bornes à l'écran et sur le serveur, graphique borné.
{
  const now = new Date(2026, 11, 30, 1, 30);
  const filter = { key: "range", from: "2026-12-01", to: "2026-12-03" } as const;
  const asked = dayRange(filter, now);
  const read = reportRange(new URLSearchParams(reportQuery(filter, now)));
  assert.deepEqual([read.period, read.from, read.to], ["range", asked.from, asked.to]);
  assert.deepEqual(read.created, { gte: read.from, lt: read.to });
  assert.equal(read.label, "du 1 déc. 2026 au 3 déc. 2026");
  // Dates dans le désordre : même période.
  const reversed = { key: "range", from: "2026-12-03", to: "2026-12-01" } as const;
  assert.equal(reportQuery(reversed, now), reportQuery(filter, now));
  // Un seul jour dans le calendrier : le rapport du jour, heure par heure.
  const single = { key: "range", from: "2026-12-02", to: "2026-12-02" } as const;
  assert.equal(isOneDay(single), true);
  assert.match(reportQuery(single, now), /^period=day&day=2026-12-02&/);
  assert.equal(isByMonth(filter), false);
  assert.equal(isByMonth({ key: "range", from: "2026-01-01", to: "2026-12-31" }), true);

  // À Kinshasa, quel que soit le fuseau du serveur : 1er, 2 et 3 décembre.
  const kin = reportRange(new URLSearchParams("period=range&from=2026-12-01&to=2026-12-03&tz=-60"));
  const series = buildSeries(
    [
      order("DELIVERED", 100, new Date("2026-11-30T23:30:00Z")), // 1er à 00h30
      order("PAID", 200, new Date("2026-12-03T22:59:00Z")), // 3 à 23h59
    ],
    kin.from,
    "range",
    { to: kin.to, tz: kin.tz },
  );
  assert.deepEqual(series.map((point) => point.date), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepEqual([series[0].revenueCents, series[2].pendingCents], [100, 200]);
  // Longue période : un point par mois.
  const year = reportRange(new URLSearchParams("period=range&from=2025-01-01&to=2025-12-31&tz=-60"));
  assert.equal(buildSeries([], year.from, "range", { to: year.to, tz: year.tz }).length, 12);
}

console.log("reports: ok");
