import assert from "node:assert/strict";
import { composeShopAddress, splitShopAddress } from "@/lib/shop-address";
import { parsePlaceHits } from "./place-search";

// Adresse de boutique : avenue et parcelle se relisent comme elles ont été saisies.
for (const [avenue, parcelle] of [["Av. du Commerce", "45"], ["Av. Kasaï, coin Tabora", "12 bis"], ["Av. Seule", ""], ["", "7"], ["", ""]]) {
  assert.deepEqual(splitShopAddress(composeShopAddress(avenue!, parcelle!)), { avenue, parcelle });
}
assert.equal(composeShopAddress(" Av. A ", "N° 45"), "Av. A, n° 45");
assert.deepEqual(splitShopAddress("Plateau, Révolution"), { avenue: "Plateau, Révolution", parcelle: "" });
assert.deepEqual(splitShopAddress(null), { avenue: "", parcelle: "" });

// OpenStreetMap → villes : pays vérifié, doublons et positions invalides écartés.
const hit = (name: string, extra: object = {}, address: object = {}) => ({
  name, lat: "0.39", lon: "9.45", ...extra,
  address: { country_code: "ga", state: "Estuaire", "ISO3166-2-lvl4": "GA-1", ...address },
});
const places = parsePlaceHits(
  [hit("Libreville"), hit("Libreville"), hit("Ailleurs", {}, { country_code: "cm" }), hit("Sans point", { lat: "x" }), hit("", {}, { town: "Ntoum", "ISO3166-2-lvl4": undefined })],
  "GA",
);
assert.deepEqual(places, [
  { name: "Libreville", province: { id: "GA-1", name: "Estuaire" }, lat: 0.39, lng: 9.45 },
  { name: "Ntoum", province: null, lat: 0.39, lng: 9.45 },
]);
console.log("places: ok");
