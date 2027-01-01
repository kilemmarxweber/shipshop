import assert from "node:assert/strict";
import {
  aggregateRevenue,
  parseBucket,
  seriesKeys,
  sourceFromKind,
  type RevenueFee,
} from "./platform-revenue";

const now = new Date(2026, 11, 30, 12);

function fee(kind: string, cents: number, createdAt: Date, extra?: Partial<RevenueFee>): RevenueFee {
  return {
    kind,
    amountCents: cents,
    amountUsdCents: cents,
    grossFeeCents: cents,
    providerCostCents: 0,
    netAmountCents: cents,
    partnerShareCents: 0,
    createdAt,
    ...extra,
  };
}

// Les nouvelles sources ne tombent plus dans « Autre ».
for (const [kind, source] of [["BOOST", "boost"], ["PRO", "pro"], ["GIFT", "gift"], ["ADS", "ads"], ["LIVE_PASS", "livePass"], ["LIVE_PASS_HELD", "livePassHeld"]]) {
  assert.equal(sourceFromKind(kind), source);
}
assert.equal(sourceFromKind("LOSS_PENALTY"), "other");

// Le pas par défaut suit la période.
assert.equal(parseBucket(null, "30d"), "day");
assert.equal(parseBucket(null, "90d"), "day");
assert.equal(parseBucket(null, "all"), "month");
assert.equal(parseBucket("year", "all"), "year");
assert.equal(parseBucket("month", "day"), "hour");
// Période libre : par jour, puis par mois quand elle est longue.
assert.equal(parseBucket(null, "range", new Date(2026, 11, 1), new Date(2026, 11, 16)), "day");
assert.equal(parseBucket(null, "range", new Date(2026, 0, 1), new Date(2026, 11, 31)), "month");
{
  // Le graphique s'arrête au dernier jour choisi, pas à aujourd'hui.
  const out = aggregateRevenue([], {
    bucket: "day",
    from: new Date(2026, 11, 1),
    to: new Date(2026, 11, 4),
    now: new Date(2026, 11, 30),
  });
  assert.deepEqual(out.series.map((point) => point.key), ["2026-12-01", "2026-12-02", "2026-12-03"]);
}

// « Tout » compte aussi les mois passés (avant : seulement le mois en cours).
{
  const fees = [
    fee("SALE", 500, new Date(2026, 8, 15)),
    fee("BOOST", 300, new Date(2026, 11, 2)),
    fee("PRO", 1000, new Date(2026, 11, 29)),
  ];
  const all = aggregateRevenue(fees, { bucket: "month", from: null, now });
  assert.equal(all.total.shipshopNetUsdCents, 1800);
  assert.deepEqual(all.series.map((p) => p.key), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(all.series[0].netBySource.sale, 500);
  assert.equal(all.series[1].shipshopNetUsdCents, 0);
  assert.deepEqual(all.series[3].netBySource, { boost: 300, pro: 1000 });
  assert.equal(all.bySource.boost.count, 1);
}

// Une période en jours garde les jours sans gain.
{
  const from = new Date(2026, 11, 24);
  const week = aggregateRevenue([fee("GIFT", 40, new Date(2026, 11, 25, 9))], { bucket: "day", from, now });
  assert.equal(week.series.length, 7);
  assert.equal(week.series[1].shipshopNetUsdCents, 40);
  assert.equal(week.series[1].label, "25 Déc");
}

// Un seul jour : 24 barres, comptées depuis minuit chez l'utilisateur.
{
  const from = new Date("2026-12-28T23:00:00Z");
  const fees = [fee("SALE", 70, new Date("2026-12-28T23:05:00Z")), fee("ADS", 30, new Date("2026-12-29T14:00:00Z"))];
  const day = aggregateRevenue(fees, { bucket: "hour", from, now });
  assert.equal(day.series.length, 24);
  assert.deepEqual(day.series[0].netBySource, { sale: 70 });
  assert.deepEqual([day.series[15].label, day.series[15].netBySource], ["15h", { ads: 30 }]);
  assert.equal(day.total.shipshopNetUsdCents, 100);
}

// Montants en CDF : le net affiché reste celui en USD enregistré.
{
  const cdf = fee("SHIPPING", 24000, now, { amountUsdCents: 1000, grossFeeCents: 48000, providerCostCents: 2400 });
  const out = aggregateRevenue([cdf], { bucket: "month", from: null, now });
  assert.equal(out.total.shipshopNetUsdCents, 1000);
  assert.equal(out.total.grossUsdCents, 2000);
  assert.equal(out.total.providerCostUsdCents, 100);
}

assert.deepEqual(seriesKeys(new Date(2025, 10, 20), new Date(2026, 0, 3), "month"), ["2025-11", "2025-12", "2026-01"]);
assert.deepEqual(seriesKeys(new Date(2025, 10, 20), now, "year"), ["2025", "2026"]);

console.log("platform-revenue: ok");
