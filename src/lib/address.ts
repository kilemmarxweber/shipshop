/** Compose une adresse lisible style HK+ (avenue / n° parcelle / quartier / commune / ville). */

export type AddressParts = {
  city: string;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  parcelle?: string | null;
};

/** Ligne unique : ville, commune, quartier, avenue, n° — séparés par des virgules. */
export function composeAddressLine(parts: AddressParts): string {
  return [
    parts.city,
    parts.commune,
    parts.quartier,
    parts.avenue,
    parts.parcelle,
  ]
    .map((p) => p?.trim() ?? "")
    .filter((p) => p.length > 0)
    .join(", ");
}

export function parseAddressLine(
  raw: string,
  fallbackCity = "Kinshasa",
): AddressParts {
  const bits = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return {
    city: bits[0] || fallbackCity,
    commune: bits[1] ?? "",
    quartier: bits[2] ?? "",
    avenue: bits[3] ?? "",
    parcelle: bits.slice(4).join(", "),
  };
}

/** « 45 », « 12 bis », « 7/B », « n° 45 » : un numéro. « Église Saint-Paul » : un repère. */
const PARCEL_NUMBER = /^(?:n\s*[°o]\s*)?(\d+\s*(?:[a-z]|bis|ter)?(?:\s*[/-]\s*[\da-z]+)?)$/i;

export function composeAddress(parts: AddressParts): string {
  const city = parts.city.trim();
  const chunks: string[] = [];

  const avenue = parts.avenue?.trim();
  // Le même champ reçoit un numéro de parcelle ou un point de repère.
  const parcelle = parts.parcelle?.trim();
  const number = parcelle ? PARCEL_NUMBER.exec(parcelle)?.[1] : undefined;
  if (avenue) {
    chunks.push(number ? `Av. ${avenue} n° ${number}` : `Av. ${avenue}`);
  } else if (number) {
    chunks.push(`Parcelle n° ${number}`);
  }
  if (parcelle && !number) chunks.push(parcelle);

  const quartier = parts.quartier?.trim();
  if (quartier) chunks.push(`Q. ${quartier}`);

  const commune = parts.commune?.trim();
  if (commune) chunks.push(`C. ${commune}`);

  chunks.push(city);
  return chunks.join(", ");
}
