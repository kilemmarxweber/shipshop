/**
 * Référentiel géographique initial : pays, provinces (ISO 3166-2) et villes
 * principales. Inséré par la migration `geo_referential` ; ensuite la base fait
 * foi et l'équipe Kwetu Shop l'administre. Les coordonnées sont des centres-villes
 * approximatifs : repère de départ, pas une adresse.
 */
import { geoSlug } from "@/lib/kinshasa-geo";

export type CountrySeed = {
  iso2: string;
  iso3: string;
  name: string;
  currency: string;
  dialCode: string;
  timezone: string;
};
export type ProvinceSeed = { id: string; name: string; timezone?: string };
/** [province, ville, latitude, longitude] */
export type CitySeed = [string, string, number, number];

export const KINSHASA_CITY_ID = "CD-KINSHASA";

/** Identifiant stable : pays + nom sans accent. Ne change pas si la ville est renommée. */
export function cityIdFor(countryIso: string, name: string) {
  return `${countryIso.toUpperCase()}-${geoSlug(name).toUpperCase()}`;
}

export const COUNTRIES: CountrySeed[] = [
  { iso2: "CD", iso3: "COD", name: "RD Congo", currency: "CDF", dialCode: "+243", timezone: "Africa/Kinshasa" },
  { iso2: "AO", iso3: "AGO", name: "Angola", currency: "AOA", dialCode: "+244", timezone: "Africa/Luanda" },
  { iso2: "CG", iso3: "COG", name: "Congo-Brazzaville", currency: "XAF", dialCode: "+242", timezone: "Africa/Brazzaville" },
];

/** L'est de la RDC est à UTC+2, l'ouest à UTC+1 (fuseau du pays). */
const EST = "Africa/Lubumbashi";

export const PROVINCES: ProvinceSeed[] = [
  { id: "CD-KN", name: "Kinshasa" },
  { id: "CD-BC", name: "Kongo-Central" },
  { id: "CD-KG", name: "Kwango" },
  { id: "CD-KL", name: "Kwilu" },
  { id: "CD-MN", name: "Mai-Ndombe" },
  { id: "CD-EQ", name: "Équateur" },
  { id: "CD-MO", name: "Mongala" },
  { id: "CD-NU", name: "Nord-Ubangi" },
  { id: "CD-SU", name: "Sud-Ubangi" },
  { id: "CD-TU", name: "Tshuapa" },
  { id: "CD-KS", name: "Kasaï", timezone: EST },
  { id: "CD-KC", name: "Kasaï-Central", timezone: EST },
  { id: "CD-KE", name: "Kasaï-Oriental", timezone: EST },
  { id: "CD-LO", name: "Lomami", timezone: EST },
  { id: "CD-SA", name: "Sankuru", timezone: EST },
  { id: "CD-HK", name: "Haut-Katanga", timezone: EST },
  { id: "CD-LU", name: "Lualaba", timezone: EST },
  { id: "CD-HL", name: "Haut-Lomami", timezone: EST },
  { id: "CD-TA", name: "Tanganyika", timezone: EST },
  { id: "CD-MA", name: "Maniema", timezone: EST },
  { id: "CD-NK", name: "Nord-Kivu", timezone: EST },
  { id: "CD-SK", name: "Sud-Kivu", timezone: EST },
  { id: "CD-IT", name: "Ituri", timezone: EST },
  { id: "CD-TO", name: "Tshopo", timezone: EST },
  { id: "CD-BU", name: "Bas-Uele", timezone: EST },
  { id: "CD-HU", name: "Haut-Uele", timezone: EST },
  { id: "AO-LUA", name: "Luanda" },
  { id: "AO-CAB", name: "Cabinda" },
  { id: "AO-ZAI", name: "Zaire" },
  { id: "AO-UIG", name: "Uíge" },
  { id: "AO-LNO", name: "Lunda-Norte" },
  { id: "AO-BGU", name: "Benguela" },
  { id: "AO-HUA", name: "Huambo" },
  { id: "AO-HUI", name: "Huíla" },
  { id: "CG-BZV", name: "Brazzaville" },
  { id: "CG-16", name: "Pointe-Noire" },
  { id: "CG-9", name: "Niari" },
  { id: "CG-13", name: "Sangha" },
  { id: "CG-8", name: "Cuvette" },
  { id: "CG-7", name: "Likouala" },
];

export const CITIES: CitySeed[] = [
  ["CD-KN", "Kinshasa", -4.325, 15.322],
  ["CD-BC", "Matadi", -5.817, 13.45],
  ["CD-BC", "Boma", -5.854, 13.053],
  ["CD-BC", "Muanda", -5.933, 12.35],
  ["CD-BC", "Mbanza-Ngungu", -5.258, 14.858],
  ["CD-KG", "Kenge", -4.806, 17.042],
  ["CD-KL", "Bandundu", -3.316, 17.367],
  ["CD-KL", "Kikwit", -5.041, 18.816],
  ["CD-MN", "Inongo", -1.95, 18.267],
  ["CD-EQ", "Mbandaka", 0.049, 18.26],
  ["CD-MO", "Lisala", 2.15, 21.517],
  ["CD-MO", "Bumba", 2.185, 22.47],
  ["CD-NU", "Gbadolite", 4.279, 21.003],
  ["CD-SU", "Gemena", 3.25, 19.767],
  ["CD-SU", "Zongo", 4.343, 18.594],
  ["CD-TU", "Boende", -0.217, 20.867],
  ["CD-KS", "Tshikapa", -6.417, 20.8],
  ["CD-KC", "Kananga", -5.896, 22.417],
  ["CD-KE", "Mbuji-Mayi", -6.136, 23.59],
  ["CD-LO", "Kabinda", -6.138, 24.48],
  ["CD-LO", "Mwene-Ditu", -7.0, 23.45],
  ["CD-SA", "Lusambo", -4.967, 23.433],
  ["CD-SA", "Lodja", -3.483, 23.433],
  ["CD-HK", "Lubumbashi", -11.664, 27.483],
  ["CD-HK", "Likasi", -10.983, 26.733],
  ["CD-HK", "Kasumbalesa", -12.2, 27.8],
  ["CD-LU", "Kolwezi", -10.717, 25.467],
  ["CD-HL", "Kamina", -8.738, 24.99],
  ["CD-TA", "Kalemie", -5.947, 29.194],
  ["CD-MA", "Kindu", -2.95, 25.95],
  ["CD-NK", "Goma", -1.679, 29.222],
  ["CD-NK", "Butembo", 0.142, 29.291],
  ["CD-NK", "Beni", 0.491, 29.473],
  ["CD-SK", "Bukavu", -2.508, 28.861],
  ["CD-SK", "Uvira", -3.395, 29.138],
  ["CD-IT", "Bunia", 1.566, 30.25],
  ["CD-TO", "Kisangani", 0.515, 25.191],
  ["CD-BU", "Buta", 2.786, 24.73],
  ["CD-HU", "Isiro", 2.774, 27.616],
  ["AO-LUA", "Luanda", -8.839, 13.289],
  ["AO-CAB", "Cabinda", -5.55, 12.2],
  ["AO-ZAI", "Mbanza Kongo", -6.267, 14.24],
  ["AO-ZAI", "Soyo", -6.134, 12.369],
  ["AO-UIG", "Uíge", -7.609, 15.061],
  ["AO-LNO", "Dundo", -7.38, 20.835],
  ["AO-BGU", "Benguela", -12.576, 13.405],
  ["AO-HUA", "Huambo", -12.776, 15.739],
  ["AO-HUI", "Lubango", -14.917, 13.492],
  ["CG-BZV", "Brazzaville", -4.263, 15.243],
  ["CG-16", "Pointe-Noire", -4.779, 11.863],
  ["CG-9", "Dolisie", -4.199, 12.667],
  ["CG-13", "Ouesso", 1.614, 16.052],
  ["CG-8", "Owando", -0.482, 15.9],
  ["CG-7", "Impfondo", 1.618, 18.062],
];
