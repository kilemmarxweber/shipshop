import assert from "node:assert/strict";
import { vehicleData, vehicleText } from "@/lib/delivery/vehicle";
import { defaultPosition, placeData, placePosition, surveyedPosition } from "./place";

const kin = { name: "Kinshasa", lat: -4.325, lng: 15.322 };
const none = { cityId: null, commune: null, quartier: null, avenue: null, parcelle: null };
const full = { cityId: "CD-KINSHASA", commune: "Gombe", quartier: "Socimat", avenue: "du Port", parcelle: "12" };
const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return null;
};

// ─── Adresse détaillée : elle compose l'adresse affichée ────────────────────
assert.deepEqual(placeData(full, kin), { ...full, address: "Av. du Port n° 12, Q. Socimat, C. Gombe, Kinshasa" });
// Un partenaire peut n'indiquer que sa ville.
assert.deepEqual(placeData({ cityId: "CD-KINSHASA" }, kin), { ...none, cityId: "CD-KINSHASA", address: "Kinshasa" });
assert.equal(code(() => placeData({ ...full, cityId: null }, null)), "CITY_REQUIRED");
assert.equal(code(() => placeData(full, null)), "BAD_CITY");
assert.equal(code(() => placeData({ ...full, commune: null }, kin)), "COMMUNE_REQUIRED");
// Tout effacé : plus d'adresse.
assert.deepEqual(placeData(none, null, { address: "x" }), { ...none, address: null });

// ─── Anciennes versions : texte libre ───────────────────────────────────────
assert.deepEqual(placeData({ address: "Quartier Socimat" }, null), { ...none, address: "Quartier Socimat" });
// Elles renvoient l'adresse affichée à chaque enregistrement : le détail reste.
assert.deepEqual(placeData({ address: "Kinshasa" }, null, { address: "Kinshasa" }), {});
assert.deepEqual(placeData({ address: "Matete" }, null, { address: "Kinshasa" }), { ...none, address: "Matete" });
assert.deepEqual(placeData({}, null, { address: "Kinshasa" }), {});

// ─── Position ───────────────────────────────────────────────────────────────
assert.equal(placePosition({}, kin), undefined);
assert.equal(placePosition({ lat: null, lng: null }, kin), null);
assert.deepEqual(placePosition({ lat: -4.3, lng: 15.3 }, kin), { lat: -4.3, lng: 15.3 });
assert.equal(code(() => placePosition({ lat: -4.3, lng: null }, kin)), "BAD_POSITION");
assert.equal(code(() => placePosition({ lat: -11.66, lng: 27.48 }, kin)), "BAD_POSITION");

const zone = { centerLat: -4.33, centerLng: 15.31 };
assert.deepEqual(defaultPosition({ zone, city: kin }), { lat: -4.33, lng: 15.31 });
assert.deepEqual(defaultPosition({ zone: null, city: kin }), { lat: kin.lat, lng: kin.lng });
assert.deepEqual(defaultPosition({}), { lat: -4.305, lng: 15.311 });
// Un centre de zone ou de ville n'est pas une position relevée.
for (const at of [defaultPosition({ zone }), defaultPosition({ city: kin }), defaultPosition({})]) {
  assert.equal(surveyedPosition(at, { zone, city: kin }), null);
}
assert.deepEqual(surveyedPosition({ lat: -4.4, lng: 15.2 }, { zone, city: kin }), { lat: -4.4, lng: 15.2 });

// ─── Moyens de transport : un ou plusieurs, le principal d'abord ────────────
assert.deepEqual(vehicleData({ vehicleTypes: ["VOITURE", "MOTO", "VOITURE"] }), {
  vehicleType: "VOITURE",
  vehicleTypes: ["VOITURE", "MOTO"],
});
assert.deepEqual(vehicleData({ vehicleTypes: [] }), { vehicleType: null, vehicleTypes: [] });
assert.deepEqual(vehicleData({}), {});
assert.deepEqual(vehicleData({ vehicleType: "MOTO" }), { vehicleType: "MOTO", vehicleTypes: ["MOTO"] });
// Une ancienne version renvoie le moyen principal : les autres restent.
assert.deepEqual(vehicleData({ vehicleType: "MOTO" }, { vehicleType: "MOTO" }), {});
assert.deepEqual(vehicleData({ vehicleType: null }, { vehicleType: "MOTO" }), { vehicleType: null, vehicleTypes: [] });
assert.equal(vehicleText(["MOTO", "VOITURE"], " ou "), "Moto ou Voiture");
assert.equal(vehicleText([]), null);

console.log("place.test.ts OK");
