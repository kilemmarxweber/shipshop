/**
 * Règles pures : catégorie d'une notification déduite de son lien, priorité
 * par défaut, et texte d'aperçu d'un message de chat. Testées sans base.
 */
import type { NotifyCategory, NotifyPriority } from "@/lib/notify/rules";

/** Catégorie (canal Android + préférence utilisateur) déduite du lien. */
export function categoryFromHref(href: string | null | undefined): NotifyCategory {
  const path = (href ?? "").split("?")[0];
  if (path.startsWith("/auth") || path.startsWith("/security")) return "security";
  if (
    path.startsWith("/messages") ||
    path.startsWith("/deal") ||
    path.startsWith("/shops/shipdeals") ||
    path.startsWith("/wanted")
  ) {
    return "messages";
  }
  if (path.startsWith("/courier") || path.startsWith("/delivery")) return "delivery";
  if (
    path.startsWith("/orders") ||
    path.startsWith("/shops/orders") ||
    path.startsWith("/shops/shipments") ||
    path.startsWith("/wallet") ||
    path.startsWith("/tickets")
  ) {
    return "orders";
  }
  if (path.startsWith("/live") || path.startsWith("/shop/") || path.startsWith("/events")) {
    return "shops";
  }
  if (path.startsWith("/product")) return "recommendations";
  return "orders";
}

export function priorityForCategory(category: NotifyCategory): NotifyPriority {
  if (category === "security") return "critical";
  if (category === "messages" || category === "orders" || category === "delivery") {
    return "high";
  }
  return "normal";
}

/** Aperçu d'un message : une ligne, 140 caractères au plus. */
export function messagePreview(body: string, empty = "Nouveau message") {
  const line = body.replace(/\s+/g, " ").trim();
  // `empty` = texte traduit (dictionnaire `push.newMessage`).
  if (!line) return empty;
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

/**
 * Photo affichée dans la notification (avatar de l'expéditeur, logo de la
 * boutique). Le téléphone la télécharge lui-même : URL https absolue
 * obligatoire. Chemin relatif → préfixé par `baseUrl`. Sinon null (pas
 * de photo plutôt qu'une image cassée).
 */
export function pushImageUrl(raw: string | null | undefined, baseUrl: string) {
  const value = raw?.trim();
  if (!value || value.startsWith("data:") || value.length > 1000) return null;
  const url = value.startsWith("/")
    ? `${baseUrl.replace(/\/$/, "")}${value}`
    : value;
  return /^https:\/\/[^\s]+$/i.test(url) ? url : null;
}
