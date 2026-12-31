/**
 * Annuaire des Business — tests purs.
 *   node --import tsx src/lib/marketplace/directory.test.ts
 */
import assert from "node:assert/strict";
import {
  distanceLabel,
  entryOfType,
  isOpenAt,
  MARKET_ENTRIES,
  parseDirectoryQuery,
  shopTimeZone,
  typesOfEntry,
} from "./directory";

// Chaque type prérempli (migration business_types) a une entrée, une seule.
const SEEDED = [
  ["COMMERCE", "boutique supermarche hypermarche vetements chaussures meubles decoration electronique informatique electromenager quincaillerie materiaux cosmetique librairie papeterie epicerie sport jouets automobile accessoires"],
  ["FOOD", "restaurant fast-food pizzeria cafe rotisserie traiteur boulangerie patisserie glacier boucherie poissonnerie alimentaire surgeles boissons"],
  ["HEALTH", "pharmacie parapharmacie materiel-medical orthopedie sante-autorisee"],
  ["OTHER", "hotel specialise autre"],
] as const;
const seeded = SEEDED.flatMap(([sector, ids]) => ids.split(" ").map((id) => ({ id, sector })));
const listed = MARKET_ENTRIES.flatMap((entry) => entry.types);
assert.equal(new Set(listed).size, listed.length, "un type dans une seule entrée");
for (const type of seeded) assert.ok(listed.includes(type.id), `${type.id} sans entrée`);
assert.equal(MARKET_ENTRIES.length, 6);

assert.equal(entryOfType({ id: "pizzeria", sector: "FOOD" }), "restaurants");
assert.equal(entryOfType({ id: "boulangerie", sector: "FOOD" }), "boulangeries");
assert.equal(entryOfType({ id: "epicerie", sector: "COMMERCE" }), "supermarches");
assert.equal(entryOfType({ id: "pharmacie", sector: "HEALTH" }), "pharmacies");
assert.equal(entryOfType({ id: "librairie", sector: "COMMERCE" }), "specialises");
// Type ajouté plus tard : il suit son secteur.
assert.equal(entryOfType({ id: "food-truck", sector: "FOOD" }), "restaurants");
assert.equal(entryOfType({ id: "opticien", sector: "HEALTH" }), "pharmacies");
assert.equal(entryOfType({ id: "salon", sector: "OTHER" }), "boutiques");
// Business créé avant les types : une boutique.
assert.equal(entryOfType(null), "boutiques");
assert.deepEqual(typesOfEntry("boulangeries", seeded), { ids: ["boulangerie", "patisserie"], untyped: false });
assert.equal(typesOfEntry("boutiques", seeded).untyped, true);

// Fuseaux : l'ouest de la RDC à UTC+1, l'est à UTC+2.
assert.equal(shopTimeZone({ countryIso: "CD", provinceId: "CD-KN" }), "Africa/Kinshasa");
assert.equal(shopTimeZone({ countryIso: "CD", provinceId: "CD-TU" }), "Africa/Kinshasa");
assert.equal(shopTimeZone({ countryIso: "CD", provinceId: "CD-HK" }), "Africa/Lubumbashi");
assert.equal(shopTimeZone({ countryIso: "CD", provinceId: "CD-NK" }), "Africa/Lubumbashi");
assert.equal(shopTimeZone({ countryIso: "CD", provinceId: null }), "Africa/Kinshasa");
assert.equal(shopTimeZone({ countryIso: "AO", provinceId: "AO-LUA", timezone: "Africa/Luanda" }), "Africa/Luanda");
assert.equal(shopTimeZone(null), "Africa/Kinshasa");

// Heures d'ouverture. Lundi 4 janvier 2027, 16 h 30 UTC = 17 h 30 à Kinshasa, 18 h 30 à Lubumbashi.
const monday = new Date("2027-01-04T16:30:00Z");
const weekdays = { alwaysOpen: false, hoursStart: "08:00", hoursEnd: "18:00", workDays: [1, 2, 3, 4, 5] };
assert.equal(isOpenAt(weekdays, "Africa/Kinshasa", monday), true);
assert.equal(isOpenAt(weekdays, "Africa/Lubumbashi", monday), false, "même instant, autre fuseau");
assert.equal(isOpenAt(weekdays, "Africa/Kinshasa", new Date("2027-01-03T12:00:00Z")), false, "dimanche fermé");
assert.equal(isOpenAt(weekdays, "Africa/Kinshasa", new Date("2027-01-04T06:59:00Z")), false, "7 h 59");
assert.equal(isOpenAt(weekdays, "Africa/Kinshasa", new Date("2027-01-04T07:00:00Z")), true, "8 h pile");
assert.equal(isOpenAt({ alwaysOpen: true }, "Africa/Kinshasa", monday), true);
assert.equal(isOpenAt({ alwaysOpen: false, workDays: [] }, "Africa/Kinshasa", monday), null, "horaires inconnus");
assert.equal(isOpenAt(null, "Africa/Kinshasa", monday), null);
// La nuit : 18 h → 2 h, le vendredi seulement.
const night = { alwaysOpen: false, hoursStart: "18:00", hoursEnd: "02:00", workDays: [5] };
assert.equal(isOpenAt(night, "Africa/Kinshasa", new Date("2027-01-08T21:00:00Z")), true, "vendredi 22 h");
assert.equal(isOpenAt(night, "Africa/Kinshasa", new Date("2027-01-09T00:30:00Z")), true, "samedi 1 h 30, ouvert depuis vendredi");
assert.equal(isOpenAt(night, "Africa/Kinshasa", new Date("2027-01-09T02:00:00Z")), false, "samedi 3 h");
assert.equal(isOpenAt(night, "Africa/Kinshasa", new Date("2027-01-09T21:00:00Z")), false, "samedi soir : pas un jour d'ouverture");

// Filtres de l'adresse.
const parse = (qs: string) => {
  const result = parseDirectoryQuery(new URLSearchParams(qs));
  assert.ok(result.success, `${qs} : ${result.success ? "" : result.error.issues[0]?.message}`);
  return result.data;
};
let q = parse("");
assert.equal(q.sort, "popular");
assert.equal(q.page, 0);
assert.equal(q.limit, 20);
assert.equal(q.near, null);
assert.equal(q.open, false);
q = parse("lat=-4.32&lng=15.31");
assert.deepEqual(q.near, { lat: -4.32, lng: 15.31 });
assert.equal(q.radiusKm, 10, "rayon par défaut");
assert.equal(q.sort, "near", "avec une position : les plus proches d'abord");
assert.equal(parse("sort=near").sort, "popular", "« près de moi » sans position : populaires");
q = parse("entry=pharmacies&open=1&delivery=true&maxPrice=5000&q=%20crème%20&page=2&limit=10&facets=1");
assert.equal(q.entry, "pharmacies");
assert.equal(q.open, true);
assert.equal(q.delivery, true);
assert.equal(q.maxPrice, 5000);
assert.equal(q.q, "crème");
assert.equal(q.page, 2);
assert.equal(q.facets, true);
assert.equal(parse("q=%20%20").q, undefined, "recherche vide ignorée");
for (const bad of ["entry=garage", "lat=abc&lng=1", "lat=95&lng=1", "limit=500", "radiusKm=80&lat=1&lng=1", "open=oui", "sort=cheap"]) {
  assert.equal(parseDirectoryQuery(new URLSearchParams(bad)).success, false, bad);
}

assert.equal(distanceLabel(0.34), "350 m");
assert.equal(distanceLabel(0.01), "50 m");
assert.equal(distanceLabel(2.44), "2,4 km");

console.log("ok - annuaire des Business");
