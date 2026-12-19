import assert from "node:assert/strict";
import { geoSlug } from "@/lib/kinshasa-geo";
import { inKinshasa } from "@/lib/nominatim-address";
import { CITY_MAX_REACH_KM, kmBetween, nearestCity, type CityPoint } from "./match";
import { CITIES, COUNTRIES, KINSHASA_CITY_ID, PROVINCES, cityIdFor } from "./referential";

// Référentiel : identifiants uniques, provinces et pays existants, RDC complète.
const ids = CITIES.map(([p, n]) => cityIdFor(p.slice(0, 2), n));
assert.equal(new Set(ids).size, ids.length);
assert.equal(new Set(PROVINCES.map((p) => p.id)).size, PROVINCES.length);
assert.equal(PROVINCES.filter((p) => p.id.startsWith("CD-")).length, 26);
for (const [province, name] of CITIES) {
  assert.ok(PROVINCES.some((p) => p.id === province), `province de ${name}`);
  assert.ok(geoSlug(name));
}
for (const p of PROVINCES) {
  assert.ok(COUNTRIES.some((c) => c.iso2 === p.id.slice(0, 2)), p.id);
  if (p.id.startsWith("CD-")) assert.ok(CITIES.some(([id]) => id === p.id), `ville dans ${p.name}`);
}
for (const c of COUNTRIES) new Intl.DateTimeFormat("fr", { timeZone: c.timezone });
assert.ok(ids.includes(KINSHASA_CITY_ID));
assert.equal(cityIdFor("ao", "Uíge"), "AO-UIGE");

const cities: CityPoint[] = CITIES.map(([p, n, lat, lng]) => {
  const id = cityIdFor(p.slice(0, 2), n);
  return { id, countryIso: p.slice(0, 2), lat, lng, delivers: id === KINSHASA_CITY_ID };
});
const at = (lat: number, lng: number, country?: string | null, list = cities) =>
  nearestCity(list, { lat, lng }, country)?.id ?? null;

// Distances : Kinshasa – Lubumbashi ≈ 1 570 km, Kinshasa – Brazzaville ≈ 11 km.
const kin = cities.find((c) => c.id === KINSHASA_CITY_ID)!;
const city = (id: string) => cities.find((c) => c.id === id)!;
assert.ok(Math.abs(kmBetween(kin, city("CD-LUBUMBASHI")) - 1570) < 30);
assert.ok(kmBetween(kin, city("CG-BRAZZAVILLE")) < 15);
assert.equal(kmBetween(kin, kin), 0);

// Frontière : Ngaliema (Kinshasa) est plus près du centre de Brazzaville.
const ngaliema = [-4.33, 15.24] as const;
assert.equal(at(...ngaliema, "CD"), KINSHASA_CITY_ID);
assert.equal(at(...ngaliema, "CG"), "CG-BRAZZAVILLE");
assert.equal(at(...ngaliema), KINSHASA_CITY_ID); // seule ville desservie
const both = cities.map((c) => (c.id === "CG-BRAZZAVILLE" ? { ...c, delivers: true } : c));
assert.equal(at(...ngaliema, null, both), null); // ambigu : on demande la ville
assert.equal(at(...ngaliema, "CG", both), "CG-BRAZZAVILLE");

assert.equal(at(-11.66, 27.48), "CD-LUBUMBASHI");
assert.equal(at(-1.0, 23.0), null); // forêt, aucune ville à 60 km
assert.ok(CITY_MAX_REACH_KM < kmBetween(city("CD-LUBUMBASHI"), city("CD-KOLWEZI")));

// Géocodage inverse : Brazzaville est dans le rectangle de Kinshasa, pas en RDC.
assert.equal(inKinshasa({ country_code: "cg" }, -4.263, 15.243), false);
assert.equal(inKinshasa({ country_code: "cd" }, -4.33, 15.31), true);
assert.equal(inKinshasa({}, -4.33, 15.31), true);

console.log("geo: ok");
