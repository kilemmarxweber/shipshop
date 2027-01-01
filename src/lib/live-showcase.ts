/**
 * « Articles à montrer », choisis avant le live : gardés dans le navigateur du
 * diffuseur, qui les présente d'un toucher depuis le catalogue. Le serveur ne
 * retient que le premier (le produit du live).
 */
const key = (liveId: string) => `live-showcase.${liveId}`;

export function setShowcase(liveId: string, productIds: string[]) {
  try {
    if (productIds.length) sessionStorage.setItem(key(liveId), JSON.stringify(productIds));
  } catch {
    /* sans stockage : pas de raccourcis */
  }
}

/** Les lignes du catalogue qui ont été choisies, dans l'ordre du choix. */
export function showcaseRows<T extends { id: string }>(liveId: string, rows: T[]): T[] {
  let ids: unknown = [];
  try {
    ids = JSON.parse(sessionStorage.getItem(key(liveId)) ?? "[]");
  } catch {
    return [];
  }
  return Array.isArray(ids) ? ids.flatMap((id) => rows.find((row) => row.id === id) ?? []) : [];
}
