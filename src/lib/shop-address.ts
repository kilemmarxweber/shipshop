/** Adresse d'une boutique : « avenue, n° parcelle » dans un seul champ. */
export function composeShopAddress(avenue: string, parcelle: string) {
  const number = parcelle.trim().replace(/^n°\s*/i, "");
  return [avenue.trim(), number && `n° ${number}`].filter(Boolean).join(", ");
}

export function splitShopAddress(address: string | null | undefined) {
  const text = address?.trim() ?? "";
  const match = /(?:^|, )n° (.+)$/.exec(text);
  return match
    ? { avenue: text.slice(0, match.index), parcelle: match[1]! }
    : { avenue: text, parcelle: "" };
}
