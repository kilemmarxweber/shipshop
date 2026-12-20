"use client";

import { fetchJson } from "@/lib/fetch-json";
import { withLikeLock } from "@/lib/like-guard";

export type FavoriteState = { favoritedByMe: boolean; favoritesCount: number };

/**
 * Garde ou retire un article des favoris. `apply` reçoit tout de suite l'état
 * voulu, puis la réponse du serveur, ou l'état d'avant en cas de refus.
 * Renvoie `false` si le serveur a refusé. Un double appui ne compte qu'une fois.
 */
export async function toggleFavorite(
  product: { id: string } & Partial<FavoriteState>,
  apply: (next: FavoriteState) => void,
): Promise<boolean> {
  const before = {
    favoritedByMe: Boolean(product.favoritedByMe),
    favoritesCount: product.favoritesCount ?? 0,
  };
  let ok = true;
  await withLikeLock(`favorite:${product.id}`, async () => {
    const favoritedByMe = !before.favoritedByMe;
    const wanted = {
      favoritedByMe,
      favoritesCount: Math.max(0, before.favoritesCount + (favoritedByMe ? 1 : -1)),
    };
    apply(wanted);
    const { res, data } = await fetchJson<{
      favorited?: boolean;
      favoritesCount?: number;
    }>(`/api/products/${product.id}/favorite`, {
      method: favoritedByMe ? "POST" : "DELETE",
    });
    ok = res.ok;
    apply(
      res.ok
        ? {
            favoritedByMe: data?.favorited ?? wanted.favoritedByMe,
            favoritesCount: data?.favoritesCount ?? wanted.favoritesCount,
          }
        : before,
    );
  });
  return ok;
}
