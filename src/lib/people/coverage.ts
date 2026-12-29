/**
 * Couverture d'un partenaire, écrite en clair : « Gombe, Limete, Kampemba
 * (Lubumbashi), Goma (toute la ville) ». Sans parenthèses : une commune de la
 * ville de l'adresse, ou un texte libre plus ancien. Fonctions pures.
 */
import { placeKey } from "@/lib/nominatim-address";

export const MAX_COVERAGE = 500;
const WHOLE = "toute la ville";

const partsOf = (text: string) => text.split(",").map((part) => part.trim()).filter(Boolean);
const tagged = (name: string, note: string) => `${name} (${note})`;
const same = (a: string, b: string) => placeKey(a) === placeKey(b);
const tagOf = (part: string) => /^(.+?)\s*\(([^()]+)\)$/.exec(part);

/** Ville écrite entre parenthèses, ou ville entière ; null pour le reste. */
function cityOf(part: string) {
  const match = tagOf(part);
  return match ? (same(match[2]!, WHOLE) ? match[1]! : match[2]!) : null;
}

const isCommune = (part: string, commune: string, city: string, home: boolean) =>
  same(part, tagged(commune, city)) || (home && same(part, commune));

/** Villes nommées dans le texte, sans doublon. */
export function coverageCities(text: string) {
  const names: string[] = [];
  for (const part of partsOf(text)) {
    const city = cityOf(part);
    if (city && !names.some((name) => same(name, city))) names.push(city);
  }
  return names;
}

export const coversCity = (text: string, city: string) =>
  partsOf(text).some((part) => same(part, tagged(city, WHOLE)));

/** `home` : ville de l'adresse, ses communes s'écrivent sans parenthèses. */
export const coversCommune = (text: string, commune: string, city: string, home: boolean) =>
  partsOf(text).some((part) => isCommune(part, commune, city, home));

/** Ajoute ou retire une commune ; elle remplace « toute la ville ». */
export function toggleCommune(text: string, commune: string, city: string, home: boolean) {
  const parts = partsOf(text);
  if (coversCommune(text, commune, city, home)) {
    return parts.filter((part) => !isCommune(part, commune, city, home)).join(", ");
  }
  const kept = parts.filter((part) => !same(part, tagged(city, WHOLE)));
  return [...kept, home ? commune : tagged(commune, city)].join(", ");
}

/** Toute la ville, à la place de ses communes ; ou l'inverse. */
export function toggleCity(text: string, city: string, communes: string[], home: boolean) {
  const parts = partsOf(text);
  if (coversCity(text, city)) return parts.filter((part) => !same(part, tagged(city, WHOLE))).join(", ");
  const kept = parts.filter((part) => !communes.some((commune) => isCommune(part, commune, city, home)));
  return [...kept, tagged(city, WHOLE)].join(", ");
}

/** Retire une ville ajoutée et ses communes. */
export const withoutCity = (text: string, city: string) =>
  partsOf(text)
    .filter((part) => {
      const named = cityOf(part);
      return !named || !same(named, city);
    })
    .join(", ");
