/**
 * ShipBoost — tests purs (sans base) du moteur de diffusion.
 *   node --import tsx src/lib/boost/engine.test.ts
 */
import assert from "node:assert/strict";
import { DEFAULT_BOOST_CONFIG, parseBoostConfig, type BoostConfig } from "./config";
import {
  exposureBlock,
  pacingFor,
  planSponsoredSlots,
  reappearGap,
  slotIndexes,
  type BoostCampaign,
  type ExposureState,
} from "./engine";
import { boostTargetLabel, distanceKm, matchBoostZone } from "./geo";
import { signServeToken, verifyServeToken } from "./viewer";
import { ALERT, nextAlert } from "./alerts";
import { conversionStatusFor, engagementDedupeKey, lastTouch } from "./job";
import { recommendationsFor } from "./report";
import { eventTime } from "./track";
import { creditedSheetMs, SHEET_VISIT_MAX_MS } from "../product-sheet";

const cfg: BoostConfig = { ...DEFAULT_BOOST_CONFIG };
const NOW = new Date("2026-12-18T12:00:00Z");
const DAY = 86_400_000;

/** Générateur pseudo-aléatoire reproductible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function campaign(over: Partial<BoostCampaign> = {}): BoostCampaign {
  return {
    id: "b1",
    productId: "p1",
    shopId: "s1",
    ownerUserId: "seller",
    category: "chaussures",
    priority: 1,
    days: 7,
    goalImpressions: 10_000,
    impressions: 0,
    startsAt: new Date(NOW.getTime() - 3.5 * DAY),
    endsAt: new Date(NOW.getTime() + 3.5 * DAY),
    status: "ACTIVE",
    targetCountry: "CD",
    targetCity: "Kinshasa",
    targetCommune: "Ngaliema",
    targetQuartier: null,
    targetAvenue: null,
    targetProvince: null,
    targetLat: null,
    targetLng: null,
    targetRadiusKm: null,
    geoStrict: false,
    ...over,
  };
}

const NGALIEMA = { country: "CD", city: "Kinshasa", commune: "Ngaliema" };
const GOMBE = { country: "CD", city: "Kinshasa", commune: "Gombe" };

function organicPage(n: number, offset = 0) {
  return Array.from({ length: n }, (_, i) => ({
    id: `o${offset + i}`,
    shopId: `os${(offset + i) % 7}`,
    category: i % 2 ? "mode" : "maison",
  }));
}

/* ---------- Géo (scénarios 2, 3) ---------- */
{
  const c = campaign({ impressions: 5000 }); // à l'heure : pas de secours
  const no = { allowPartial: false, allowFallback: false };
  assert.equal(matchBoostZone(c, NGALIEMA, no).ok, true, "Ngaliema voit le boost Ngaliema");
  assert.equal(matchBoostZone(c, { ...NGALIEMA, commune: "ngaliéma" }, no).ok, true, "accents / casse");
  assert.equal(matchBoostZone(c, { ...NGALIEMA, country: "RDC" }, no).ok, true, "RDC = CD");
  assert.equal(matchBoostZone(c, GOMBE, no).ok, false, "Gombe ne reçoit pas Ngaliema");
  assert.equal(matchBoostZone(c, { city: "Lubumbashi", commune: "Ngaliema" }, no).ok, false);
  const fb = matchBoostZone(c, GOMBE, { allowPartial: true, allowFallback: true });
  assert.equal(fb.ok && fb.level, "widened", "secours explicite : même ville");
  assert.equal(
    matchBoostZone(c, { city: "Lubumbashi" }, { allowPartial: true, allowFallback: true }).ok,
    false,
    "jamais d'élargissement vers une autre ville",
  );
  assert.equal(
    matchBoostZone({ ...c, geoStrict: true }, GOMBE, { allowPartial: true, allowFallback: true }).ok,
    false,
    "zone stricte : aucun secours",
  );
  const partial = matchBoostZone(c, { country: "CD", city: "Kinshasa" }, { allowPartial: true, allowFallback: false });
  assert.equal(partial.ok && partial.level, "partial");
  assert.equal(matchBoostZone(c, {}, { allowPartial: true, allowFallback: true }).ok, false, "sans zone : pas de boost local");
  const global = matchBoostZone(campaign({ targetCountry: null, targetCity: null, targetCommune: null }), {}, no);
  assert.equal(global.ok && global.level, "global");
  // Rayon : 3 km autour d'un point de Ngaliema
  const r = campaign({ targetCity: null, targetCommune: null, targetLat: -4.36, targetLng: 15.25, targetRadiusKm: 3 });
  assert.equal(matchBoostZone(r, { lat: -4.37, lng: 15.26 }, no).ok, true, "dans le rayon");
  assert.equal(matchBoostZone(r, { lat: -4.32, lng: 15.31 }, no).ok, false, "hors rayon");
  assert.ok(distanceKm(-4.36, 15.25, -4.37, 15.26) < 2);
  assert.equal(boostTargetLabel(c), "CD · Kinshasa · Ngaliema");
}

/* ---------- Moteur : zone + hors zone dans le fil ---------- */
{
  const c = campaign({ impressions: 5000 });
  const plan = (viewer: object) =>
    planSponsoredSlots({
      now: NOW,
      today: "2026-12-18",
      cfg,
      campaigns: [c],
      viewer: { ...viewer, userId: "u1" },
      exposures: new Map(),
      basePosition: 0,
      organic: organicPage(16),
      category: null,
      rand: rng(1),
    });
  assert.equal(plan(NGALIEMA).length, 1, "scénario 2 : servi à Ngaliema");
  assert.equal(plan(GOMBE).length, 0, "scénario 3 : pas servi à Gombe");
  // En retard (≥ 25 % du temps, < 50 % du rythme) : secours autorisé
  const late = campaign({ impressions: 200 });
  const planLate = planSponsoredSlots({
    now: NOW, today: "2026-12-18", cfg, campaigns: [late], viewer: { ...GOMBE, userId: "u1" },
    exposures: new Map(), basePosition: 0, organic: organicPage(16), category: null, rand: rng(2),
  });
  assert.equal(planLate.length, 1, "secours explicite quand l'audience manque");
  assert.equal(planLate[0]!.geoLevel, "widened");
  const planOff = planSponsoredSlots({
    now: NOW, today: "2026-12-18", cfg: { ...cfg, geoFallback: false }, campaigns: [late],
    viewer: { ...GOMBE, userId: "u1" }, exposures: new Map(), basePosition: 0,
    organic: organicPage(16), category: null, rand: rng(2),
  });
  assert.equal(planOff.length, 0, "secours coupé par l'admin");
  // Le vendeur ne voit pas son propre boost
  const own = planSponsoredSlots({
    now: NOW, today: "2026-12-18", cfg, campaigns: [c], viewer: { ...NGALIEMA, userId: "seller" },
    exposures: new Map(), basePosition: 0, organic: organicPage(16), category: null, rand: rng(3),
  });
  assert.equal(own.length, 0);
  // « Mode » séparée : un ancien article boosté reste servi avec « Vêtements »
  const filtered = (category: string) =>
    planSponsoredSlots({
      now: NOW, today: "2026-12-18", cfg, campaigns: [campaign({ impressions: 5000, category: "Mode" })],
      viewer: { ...NGALIEMA, userId: "u1" }, exposures: new Map(), basePosition: 0,
      organic: organicPage(16), category, rand: rng(1),
    }).length;
  assert.equal(filtered("Vêtements"), 1);
  assert.equal(filtered("Mode"), 1);
  assert.equal(filtered("Chaussures"), 0);
}

/* ---------- Simulation d'un visiteur qui fait défiler (scénarios 4, 5) ---------- */
function simulate(
  campaigns: BoostCampaign[],
  pages: number,
  config: BoostConfig,
  seed: number,
  pageSize = 16,
) {
  const exposures = new Map<string, ExposureState>();
  const appearances: { id: string; position: number }[] = [];
  let position = 0;
  const rand = rng(seed);
  for (let page = 0; page < pages; page += 1) {
    const organic = organicPage(pageSize, page * pageSize);
    const picks = planSponsoredSlots({
      now: NOW, today: "2026-12-18", cfg: config, campaigns,
      viewer: { ...NGALIEMA, userId: "u1" }, exposures, basePosition: position,
      organic, category: null, rand,
    });
    for (const p of picks) {
      const prev = exposures.get(p.campaign.id);
      appearances.push({ id: p.campaign.id, position: p.position });
      exposures.set(p.campaign.id, {
        boostId: p.campaign.id,
        served: (prev?.served ?? 0) + 1,
        impressions: (prev?.impressions ?? 0) + 1,
        lastPosition: p.position,
        nextGap: p.nextGap,
        dayKey: "2026-12-18",
        dayServed: (prev?.dayServed ?? 0) + 1,
        dayImpressions: (prev?.dayImpressions ?? 0) + 1,
      });
    }
    position += organic.length + picks.length;
  }
  return { appearances, exposures };
}

{
  // Caps journaliers levés pour observer la règle d'écart seule.
  const loose: BoostConfig = { ...cfg, maxServedPerDay: 50, maxImpressionsPerDay: 50, maxImpressionsTotal: 500 };
  const c = campaign({ impressions: 5000 });
  const { appearances } = simulate([c], 12, loose, 7);
  assert.ok(appearances.length >= 4, `réapparaît (${appearances.length} fois)`);
  for (let i = 1; i < appearances.length; i += 1) {
    const gap = appearances[i]!.position - appearances[i - 1]!.position;
    assert.ok(gap >= loose.reappearMin, `écart ${gap} ≥ ${loose.reappearMin}`);
  }
  // L'écart tiré reste dans la plage configurée
  for (let k = 0; k < 200; k += 1) {
    const g = reappearGap(loose, { repeat: k % 9, behind: k % 2 === 0, rand: (k * 37) % 100 / 100 });
    assert.ok(g >= loose.reappearMin && g <= loose.reappearMax);
  }
  // Configurable par l'admin sans nouvelle version de l'app
  const wide = { ...loose, reappearMin: 12, reappearMax: 14, slotEvery: 3, firstSlot: 0 };
  const w = simulate([c], 10, wide, 9);
  for (let i = 1; i < w.appearances.length; i += 1) {
    assert.ok(w.appearances[i]!.position - w.appearances[i - 1]!.position >= 12);
  }

  // Scénario 5 : plafonds par visiteur
  const capped = simulate([c], 40, cfg, 11);
  assert.ok(capped.appearances.length <= cfg.maxServedPerDay, "plafond journalier respecté");
  const e: ExposureState = {
    boostId: "b1", served: 3, impressions: cfg.maxImpressionsTotal, lastPosition: 0,
    nextGap: 5, dayKey: "2026-12-17", dayServed: 0, dayImpressions: 0,
  };
  assert.equal(exposureBlock(e, 100, "2026-12-18", cfg), "total_cap");
  assert.equal(exposureBlock({ ...e, impressions: 1, dayKey: "2026-12-18", dayServed: 99 }, 100, "2026-12-18", cfg), "day_cap");
  assert.equal(exposureBlock({ ...e, impressions: 1, lastPosition: 98 }, 100, "2026-12-18", cfg), "gap");
  assert.equal(exposureBlock({ ...e, impressions: 1, lastPosition: 90 }, 100, "2026-12-18", cfg), null);
}

/* ---------- Pas deux boosts de suite de la même boutique ---------- */
{
  const a = campaign({ id: "a", productId: "pa", shopId: "S", impressions: 5000 });
  const b = campaign({ id: "b", productId: "pb", shopId: "S", impressions: 5000 });
  const picks = planSponsoredSlots({
    now: NOW, today: "2026-12-18", cfg, campaigns: [a, b], viewer: { ...NGALIEMA, userId: "u" },
    exposures: new Map(), basePosition: 0, organic: organicPage(16), category: null, rand: rng(5),
  });
  assert.equal(picks.length, 1, "la 2e campagne de la même boutique attend");
  assert.deepEqual(slotIndexes(16, cfg), [2, 8]);
  assert.deepEqual(slotIndexes(2, cfg), []);
}

/* ---------- Scénario 6 : deux campagnes concurrentes, partage équitable ---------- */
{
  const a = campaign({ id: "A", productId: "pA", shopId: "SA", impressions: 0 });
  const b = campaign({ id: "B", productId: "pB", shopId: "SB", impressions: 0 });
  const counts = { A: 0, B: 0 };
  const rand = rng(42);
  const tight: BoostConfig = { ...cfg, maxPerPage: 1 };
  for (let v = 0; v < 4000; v += 1) {
    const picks = planSponsoredSlots({
      now: NOW, today: "2026-12-18", cfg: tight, campaigns: [a, b],
      viewer: { ...NGALIEMA, userId: `u${v}` }, exposures: new Map(), basePosition: 0,
      organic: organicPage(16), category: null, rand,
    });
    for (const p of picks) {
      counts[p.campaign.id as "A" | "B"] += 1;
      // Le pacing se met à jour au fil des impressions réelles.
      p.campaign.impressions += 1;
    }
  }
  const share = counts.A / (counts.A + counts.B);
  assert.ok(share > 0.45 && share < 0.55, `partage équitable (${(share * 100).toFixed(1)} %)`);
  // Une campagne en avance cède la place à celle en retard
  const ahead = campaign({ id: "X", productId: "pX", shopId: "SX", impressions: 9000 });
  const behind = campaign({ id: "Y", productId: "pY", shopId: "SY", impressions: 1000 });
  const c2 = { X: 0, Y: 0 };
  const r2 = rng(3);
  for (let v = 0; v < 2000; v += 1) {
    const picks = planSponsoredSlots({
      now: NOW, today: "2026-12-18", cfg: tight, campaigns: [ahead, behind],
      viewer: { ...NGALIEMA, userId: `v${v}` }, exposures: new Map(), basePosition: 0,
      organic: organicPage(16), category: null, rand: r2,
    });
    for (const p of picks) c2[p.campaign.id as "X" | "Y"] += 1;
  }
  assert.ok(c2.Y > c2.X * 3, `rattrapage du retard (${c2.Y} vs ${c2.X})`);
}

/* ---------- Pacing, fin de campagne, arrêt (scénario 10) ---------- */
{
  const onTime = pacingFor(campaign({ impressions: 5000 }), NOW, cfg);
  assert.equal(onTime.factor, 1);
  assert.ok(pacingFor(campaign({ impressions: 1000 }), NOW, cfg).factor > 1, "accélère en retard");
  assert.ok(pacingFor(campaign({ impressions: 8000 }), NOW, cfg).factor < 1, "ralentit en avance");
  assert.equal(pacingFor(campaign({ impressions: 10_000 }), NOW, cfg).factor, 0, "objectif atteint : arrêt");
  const ended = campaign({ impressions: 10, endsAt: new Date(NOW.getTime() - 1000) });
  const suspended = campaign({ id: "s", status: "SUSPENDED", impressions: 10 });
  const picks = planSponsoredSlots({
    now: NOW, today: "2026-12-18", cfg, campaigns: [ended, suspended],
    viewer: { ...NGALIEMA, userId: "u" }, exposures: new Map(), basePosition: 0,
    organic: organicPage(16), category: null, rand: rng(1),
  });
  assert.equal(picks.length, 0, "campagne terminée / suspendue : jamais servie");
  // Objectif par défaut = durée × objectif/jour
  assert.equal(pacingFor(campaign({ goalImpressions: null }), NOW, cfg).goal, 7 * cfg.goalPerDay);
}

/* ---------- Jetons signés (scénario 13) ---------- */
{
  // Heure d'envoi à la milliseconde : « vue 1 s » se mesure depuis le vrai envoi.
  const at = NOW.getTime() + 937;
  const precise = signServeToken("viewerA", { boostId: "b1", productId: "p1", servedAt: at / 1000, position: 1, since: -1, repeat: 1 });
  const back = verifyServeToken(precise, "viewerA", { ttlHours: 24, nowMs: at });
  assert.equal(Math.round(back!.servedAt * 1000), at, "milliseconde conservée");
  const claims = { boostId: "b1", productId: "p1", servedAt: Math.floor(NOW.getTime() / 1000), position: 8, since: 6, repeat: 2 };
  const token = signServeToken("viewerA", claims);
  const ok = verifyServeToken(token, "viewerA", { ttlHours: 24, nowMs: NOW.getTime() + 5000 });
  assert.equal(ok?.boostId, "b1");
  assert.equal(ok?.since, 6);
  assert.equal(verifyServeToken(token, "viewerB", { ttlHours: 24, nowMs: NOW.getTime() }), null, "autre visiteur");
  const forged = token.replace(".8.", ".9.");
  assert.equal(verifyServeToken(forged, "viewerA", { ttlHours: 24, nowMs: NOW.getTime() }), null, "position falsifiée");
  const otherBoost = token.replace("b1.", "b2.");
  assert.equal(verifyServeToken(otherBoost, "viewerA", { ttlHours: 24, nowMs: NOW.getTime() }), null, "campagne falsifiée");
  assert.equal(verifyServeToken(token, "viewerA", { ttlHours: 24, nowMs: NOW.getTime() + 25 * 3_600_000 }), null, "expiré");
  assert.equal(verifyServeToken("x".repeat(40), "viewerA", { ttlHours: 24 }), null);
  assert.notEqual(signServeToken("viewerA", claims), token, "chaque placement a son propre identifiant");
}

/* ---------- Alertes : sans excès ---------- */
{
  const base = { status: "ACTIVE", statusReason: null, impressions: 0, progress: 0, elapsed: 0.1, behind: false, hasReport: false };
  assert.equal(nextAlert({ ...base, sent: 0 })?.key, "ACTIVATED");
  // 80 % d'un coup : seulement 75 %, les paliers inférieurs sont marqués sans envoi
  const jump = nextAlert({ ...base, sent: ALERT.ACTIVATED, impressions: 8000, progress: 0.8 });
  assert.equal(jump?.key, "P75");
  assert.ok(jump && (jump.skip & ALERT.P25) && (jump.skip & ALERT.P50));
  assert.equal(nextAlert({ ...base, sent: ALERT.ACTIVATED | ALERT.P75 | jump!.skip, impressions: 8000, progress: 0.8 }), null);
  assert.equal(nextAlert({ ...base, status: "COMPLETED", sent: 1, hasReport: false }), null, "fin : attend le rapport");
  assert.equal(nextAlert({ ...base, status: "COMPLETED", sent: 1, hasReport: true })?.key, "ENDED");
  assert.equal(nextAlert({ ...base, status: "COMPLETED", sent: ALERT.ENDED, hasReport: true }), null);
}

/* ---------- Attribution (scénario 9) ---------- */
{
  const at = new Date(NOW.getTime());
  const clicks = [{ boostId: "b1", viewer: "v", createdAt: new Date(NOW.getTime() - 2 * DAY) }];
  const views = [{ boostId: "b2", viewer: "v", createdAt: new Date(NOW.getTime() - 3_600_000) }];
  const t = lastTouch({ viewer: "v", at, boostIds: ["b1", "b2"], clicks, views }, cfg);
  assert.deepEqual([t?.boostId, t?.kind], ["b1", "CLICK"], "après clic prime sur après vue");
  const v = lastTouch({ viewer: "v", at, boostIds: ["b2"], clicks: [], views }, cfg);
  assert.equal(v?.kind, "VIEW");
  assert.equal(lastTouch({ viewer: "v", at, boostIds: ["b2"], clicks: [], views }, { ...cfg, viewAttribution: false }), null);
  assert.equal(lastTouch({ viewer: "w", at, boostIds: ["b1"], clicks, views }, cfg), null, "un autre client n'est pas attribué");
  const old = [{ boostId: "b1", viewer: "v", createdAt: new Date(NOW.getTime() - 9 * DAY) }];
  assert.equal(lastTouch({ viewer: "v", at, boostIds: ["b1"], clicks: old, views: [] }, cfg), null, "hors fenêtre");
  const after = [{ boostId: "b1", viewer: "v", createdAt: new Date(NOW.getTime() + 60_000) }];
  assert.equal(lastTouch({ viewer: "v", at, boostIds: ["b1"], clicks: after, views: [] }, cfg), null, "contact après l'achat");
  assert.equal(conversionStatusFor("DELIVERED"), "CONFIRMED");
  assert.equal(conversionStatusFor("PICKED_UP"), "CONFIRMED");
  assert.equal(conversionStatusFor("PAID"), "PENDING");
  assert.equal(conversionStatusFor("REFUNDED"), "CANCELLED");
  // Scénario 8 : like/unlike/like = une seule interaction
  const k1 = engagementDedupeKey("LIKE", "b1", "v", NOW);
  const k2 = engagementDedupeKey("LIKE", "b1", "v", new Date(NOW.getTime() + 3 * DAY));
  assert.equal(k1, k2);
}

/* ---------- Temps sur la fiche et heure des événements ---------- */
{
  assert.equal(creditedSheetMs({ deltaMs: 10_000, elapsedMs: null, durationMs: 0 }), 10_000);
  assert.equal(creditedSheetMs({ deltaMs: 10_000, elapsedMs: 10_050, durationMs: 10_000 }), 10_000);
  assert.equal(creditedSheetMs({ deltaMs: 20_000, elapsedMs: 100, durationMs: 0 }), 1_600, "jamais plus que le temps écoulé");
  assert.equal(creditedSheetMs({ deltaMs: 600_000, elapsedMs: null, durationMs: 0 }), 20_000, "tranche plafonnée");
  assert.equal(creditedSheetMs({ deltaMs: 10_000, elapsedMs: 10_000, durationMs: SHEET_VISIT_MAX_MS - 2_000 }), 2_000, "visite plafonnée");
  assert.equal(creditedSheetMs({ deltaMs: -5, elapsedMs: -9_000, durationMs: 0 }), 0);

  const servedAt = NOW.getTime() / 1000 - 60;
  const seen = NOW.getTime() - 5_000;
  assert.equal(eventTime({ servedAt }, { at: seen }, NOW), seen, "heure de la vue, pas de l'envoi");
  assert.equal(eventTime({ servedAt }, { at: 0 }, NOW), servedAt * 1000, "jamais avant l'envoi de la carte");
  assert.equal(eventTime({ servedAt }, { at: NOW.getTime() + DAY }, NOW), NOW.getTime(), "jamais dans le futur");
  assert.equal(eventTime({ servedAt }, {}, NOW), NOW.getTime());
}

/* ---------- Réglages et rapport ---------- */
{
  assert.deepEqual(parseBoostConfig(null), DEFAULT_BOOST_CONFIG);
  assert.equal(parseBoostConfig({ reappearMin: 7 }).reappearMin, 7);
  assert.deepEqual(parseBoostConfig({ reappearMin: 12, reappearMax: 6 }), DEFAULT_BOOST_CONFIG, "incohérent → défauts");
  const recos = recommendationsFor({
    completionPct: 40, ctr: 0.002, clicks: 30, orders: 0, avgFrequency: 4,
    geoStrict: true, hasFineZone: true, goalReached: false,
  });
  assert.equal(recos.length, 4);
}

console.log("shipboost engine: ok");
