/**
 * Une seule requête de like par produit à la fois (comme l'app mobile) :
 * les clics répétés pendant l'aller-retour serveur sont ignorés, ce qui
 * évite les états incohérents (POST puis DELETE croisés).
 */
const inflight = new Set<string>();

export async function withLikeLock<T>(productId: string, run: () => Promise<T>) {
  if (inflight.has(productId)) return undefined;
  inflight.add(productId);
  try {
    return await run();
  } finally {
    inflight.delete(productId);
  }
}
