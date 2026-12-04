import assert from "node:assert/strict";
import { validateGpsPoint, metersBetweenPoints } from "./gps";
import {
  hysteresisMeters,
  levelForDistance,
  proximityConfig,
  proximityDecision,
} from "./proximity";
import { canTransition, currentStage, stageFromStatus } from "./stages";

const config = proximityConfig({});

// Étapes déduites des statuts historiques
{
  assert.equal(stageFromStatus("PAID"), "PENDING");
  assert.equal(stageFromStatus("FULFILLING"), "ASSIGNED");
  assert.equal(stageFromStatus("OUT_FOR_DELIVERY"), "IN_TRANSIT");
  assert.equal(stageFromStatus("AWAITING_CONFIRM"), "DELIVERED");
  assert.equal(stageFromStatus("REFUNDED"), "CANCELLED");
}

// L'étape stockée l'emporte si elle est plus avancée que le statut
{
  assert.equal(
    currentStage({ status: "ASSIGNED", deliveryStage: "PICKED_UP", courierId: "c" }),
    "PICKED_UP",
  );
  // Une route historique a fait avancer le statut : il gagne
  assert.equal(
    currentStage({ status: "OUT_FOR_DELIVERY", deliveryStage: "PICKED_UP", courierId: "c" }),
    "IN_TRANSIT",
  );
  // Annulation et remise QR priment toujours
  assert.equal(
    currentStage({ status: "CANCELLED", deliveryStage: "NEAR_DESTINATION", courierId: "c" }),
    "CANCELLED",
  );
  assert.equal(
    currentStage({ status: "AWAITING_CONFIRM", deliveryStage: "ARRIVED", courierId: "c" }),
    "DELIVERED",
  );
  // Livreur retiré : retour à PENDING
  assert.equal(
    currentStage({ status: "PAID", deliveryStage: "PICKED_UP", courierId: null }),
    "PENDING",
  );
}

// Transitions interdites
{
  assert.equal(canTransition("PENDING", "pickup"), false);
  assert.equal(canTransition("ASSIGNED", "arrive"), false);
  assert.equal(canTransition("DELIVERED", "fail"), false);
  assert.equal(canTransition("IN_TRANSIT", "return"), false);
  assert.equal(canTransition("ASSIGNED", "pickup"), true);
  assert.equal(canTransition("ASSIGNED", "start"), true);
  assert.equal(canTransition("NEAR_DESTINATION", "arrive"), true);
  assert.equal(canTransition("DELIVERY_FAILED", "return"), true);
}

// GPS : validations
{
  const now = Date.UTC(2026, 11, 2, 12);
  const base = { lat: -4.32, lng: 15.31, recordedAt: now };
  assert.deepEqual(validateGpsPoint(base, null, now), { ok: true, usableForAlerts: true });
  assert.deepEqual(validateGpsPoint({ ...base, lat: 120 }, null, now), { ok: false, reason: "range" });
  assert.deepEqual(validateGpsPoint({ lat: 0, lng: 0, recordedAt: now }, null, now), {
    ok: false,
    reason: "null_island",
  });
  assert.deepEqual(validateGpsPoint({ ...base, recordedAt: now + 10 * 60_000 }, null, now), {
    ok: false,
    reason: "future",
  });
  assert.deepEqual(validateGpsPoint({ ...base, mocked: true }, null, now), {
    ok: false,
    reason: "mocked",
  });
  // Saut de ~11 km en 10 s : falsifié
  const jump = validateGpsPoint(
    { lat: -4.22, lng: 15.31, recordedAt: now },
    { lat: -4.32, lng: 15.31, recordedAt: now - 10_000 },
    now,
  );
  assert.deepEqual(jump, { ok: false, reason: "speed" });
  // Précision médiocre : gardé, mais pas d'alerte
  assert.deepEqual(validateGpsPoint({ ...base, accuracyM: 900 }, null, now), {
    ok: true,
    usableForAlerts: false,
  });
  // Ancien point renvoyé après une coupure réseau : historique seulement
  assert.deepEqual(validateGpsPoint({ ...base, recordedAt: now - 20 * 60_000 }, null, now), {
    ok: true,
    usableForAlerts: false,
  });
  const d = metersBetweenPoints({ lat: -4.32, lng: 15.31 }, { lat: -4.33, lng: 15.31 });
  assert.ok(d > 1100 && d < 1120);
}

// Proximité : seuils, hystérésis, une seule alerte par seuil
{
  assert.deepEqual(config.thresholds, [5000, 2000, 1000, 300, 100]);
  assert.ok(config.pushThresholds.has(1000) && config.pushThresholds.has(100));
  assert.equal(levelForDistance(6000, config), 0);
  // Juste sous 5 km mais dans la marge de tolérance : pas encore franchi
  assert.equal(levelForDistance(4900, config), 0);
  assert.equal(levelForDistance(4400, config), 1);
  assert.equal(levelForDistance(80, config), 5);
  assert.ok(hysteresisMeters(100, 200) <= 30);

  const first = proximityDecision({ distanceM: 1500, previousLevel: 0, config });
  assert.deepEqual(first, { level: 2, crossed: 2000 });
  // Même distance à nouveau : rien
  assert.deepEqual(proximityDecision({ distanceM: 1500, previousLevel: 2, config }), {
    level: 2,
    crossed: null,
  });
  // Le livreur s'éloigne : le niveau ne redescend pas, pas de nouvelle alerte
  assert.deepEqual(proximityDecision({ distanceM: 3000, previousLevel: 2, config }), {
    level: 2,
    crossed: null,
  });
  // Plusieurs seuils franchis d'un coup : seul le plus proche est notifié
  assert.deepEqual(proximityDecision({ distanceM: 250, previousLevel: 2, config }), {
    level: 4,
    crossed: 300,
  });
}

// Configuration serveur
{
  const custom = proximityConfig({
    DELIVERY_PROXIMITY_METERS: "100, 3000, 800",
    DELIVERY_PROXIMITY_PUSH_METERS: "800,999",
  });
  assert.deepEqual(custom.thresholds, [3000, 800, 100]);
  assert.deepEqual([...custom.pushThresholds], [800]);
}

console.log("delivery.test.ts OK");
