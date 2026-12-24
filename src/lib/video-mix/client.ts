/**
 * Lecture côté site (sans dépendance serveur) : une vidéo mixée porte déjà
 * sa musique. Elle est alors lue avec son propre son, sans musique séparée
 * par-dessus (sinon la musique serait doublée).
 */
import { isVideoUrl, videoPosterUrl } from "@/lib/media";

/** Vidéo déjà mixée par le serveur (/uploads/videos/mix/<id>.mp4). */
export function isMixedVideoUrl(url: string | null | undefined) {
  return /\/videos\/mix\/[^/?#]+\.mp4(?:[?#]|$)/i.test(String(url ?? ""));
}

/**
 * Toutes les vidéos de l'article portent déjà leur musique (la vignette
 * .jpg d'une vidéo, enregistrée à l'envoi, n'est pas une photo).
 */
export function allVideosMixed(urls: string[] | null | undefined) {
  const list = urls ?? [];
  const posters = new Set(list.filter(isVideoUrl).map(videoPosterUrl));
  const media = list.filter((url) => !posters.has(url));
  return media.length > 0 && media.every(isMixedVideoUrl);
}

/**
 * Musique à jouer à part (adresse), ou null : pas de son, ou son déjà
 * dans la vidéo mixée.
 */
export function soundOf(product: {
  images?: string[] | null;
  soundtrack?: { audioUrl?: string | null } | null;
}): string | null {
  const url = product.soundtrack?.audioUrl ?? null;
  if (!url) return null;
  return allVideosMixed(product.images) ? null : url;
}
