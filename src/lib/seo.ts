/** Titres, descriptions et aperçus de partage des pages publiques. */
import type { Metadata } from "next";

import { isImageUrl, isVideoUrl, videoPosterUrl } from "@/lib/media";

export const SITE_NAME = "Kuetu Shop";
/** Aperçu quand la page n'a pas d'image à elle. */
export const DEFAULT_SHARE_IMAGE = "/icon-192.png";
/** Fiche ou boutique disparue : la page affiche son message, les moteurs l'ignorent. */
export const MISSING_METADATA: Metadata = { title: `Page introuvable · ${SITE_NAME}`, robots: { index: false } };

export function siteUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000"
  ).replace(/\/$/, "");
}

/** Une ligne, coupée à un mot : les moteurs affichent environ 160 caractères. */
export function excerpt(text: string | null | undefined, max = 160) {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2))}…`;
}

/** Première photo, sinon l'affiche de la première vidéo. */
export function shareImage(media: readonly string[]) {
  const photo = media.find((url) => isImageUrl(url));
  if (photo) return photo;
  const video = media.find((url) => isVideoUrl(url));
  return video ? videoPosterUrl(video) : null;
}

export function pageMetadata(page: {
  title: string;
  description: string;
  path: string;
  image?: string | null;
}): Metadata {
  const { title, description, path } = page;
  const images = [page.image || DEFAULT_SHARE_IMAGE];
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: SITE_NAME, type: "website", locale: "fr_FR", images },
    twitter: { card: page.image ? "summary_large_image" : "summary", title, description, images },
  };
}
