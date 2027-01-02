/**
 * Mots français des codes que des écrans montraient tels quels (« SUCCESS »,
 * « PLATFORM_FEE », « CHECKED_IN »…). Copie à l'identique dans l'app :
 * ShipShop/src/status-words.ts. Statuts d'une commande : voir order-step.ts.
 */
export const STATUS_WORDS = {
  ticket: { PAID: "Payé", CHECKED_IN: "Déjà utilisé", REFUNDED: "Remboursé", VOID: "Annulé" },
  event: {
    DRAFT: "Brouillon",
    ON_SALE: "En vente",
    CLOSED: "Ventes fermées",
    CANCELLED: "Annulé",
    ENDED: "Terminé",
  },
  ticketRefund: { PENDING: "En attente", APPROVED: "Acceptée", REJECTED: "Refusée" },
  wanted: { OPEN: "Ouverte", MATCHED: "Article trouvé", EXPIRED: "Expirée", CANCELLED: "Annulée" },
  wantedOffer: { PENDING: "En attente", ACCEPTED: "Acceptée", DECLINED: "Refusée" },
  shipdeal: {
    PENDING: "En attente",
    COUNTERED: "Contre-proposition",
    ACCEPTED: "Acceptée",
    PAID: "Payée",
    EXPIRED: "Expirée",
    CANCELLED: "Annulée",
    REJECTED: "Refusée",
    DRAFT: "Brouillon",
  },
  wallet: {
    PENDING: "En attente",
    SUCCESS: "Confirmé",
    POSTED: "Confirmé",
    FAILED: "Échoué",
    REJECTED: "Refusé",
    EXPIRED: "Expiré",
  },
  fee: {
    SALE: "Vente",
    SHIPPING: "Livraison",
    WITHDRAWAL: "Retrait",
    TICKET: "Billet",
    DEPOSIT: "Recharge",
    TRANSFER_EXTERNAL: "Envoi mobile money",
    TRANSFER_INTERNAL: "Envoi entre comptes",
    LOSS_PENALTY: "Pénalité de perte",
    BOOST: "ShopBoost",
    PRO: "Abonnement ShopPro",
    GIFT: "Part sur les cadeaux",
    ADS: "Publicité",
    LIVE_PASS: "Forfait direct",
    LIVE_PASS_HELD: "Forfait à reverser",
  },
  issue: {
    WRONG_SIZE: "Mauvaise taille",
    WRONG_COLOR: "Mauvaise couleur",
    DEFECT: "Produit défectueux",
    WRONG_PRODUCT: "Mauvais produit",
    OTHER: "Autre problème",
  },
  gift: { SMALL: "Spark", MEDIUM: "Boost", PREMIUM: "Crown", CUSTOM: "Cadeau libre" },
  importJob: {
    PENDING: "En attente",
    RUNNING: "En cours",
    COMPLETED: "Terminé",
    FAILED: "Échoué",
    CANCELLED: "Annulé",
  },
  syncMode: { ONE_SHOT: "Une seule fois", MANUAL: "Manuelle", AUTO: "Automatique" },
  platform: {
    GOOGLE: "Google",
    TIKTOK: "TikTok",
    TIKTOK_SHOP: "TikTok Shop",
    FACEBOOK: "Facebook",
    FACEBOOK_BUSINESS: "Facebook Business",
    INSTAGRAM_BUSINESS: "Instagram Business",
    GOOGLE_MERCHANT: "Google Merchant",
  },
} as const;

/** Le mot du code. Code inconnu de cette version : « Autre », jamais le code. */
export function statusWord(list: keyof typeof STATUS_WORDS, code: string | null | undefined) {
  return (STATUS_WORDS[list] as Record<string, string>)[code ?? ""] ?? "Autre";
}

/** Lignes du portefeuille hors achats, recharges, envois et retraits. */
export function walletEntryWord(row: { type: string; reference?: string | null; metadata?: unknown }) {
  const detail = (row.metadata ?? {}) as { kind?: string; preorderAdvance?: boolean };
  switch (row.type) {
    case "PLATFORM_FEE":
      if (detail.kind === "SHIPPRO") return "Abonnement ShopPro";
      return row.reference?.startsWith("BOOST-") ? "ShopBoost" : "Service Kuetu Shop";
    case "ESCROW_RELEASE":
      if (detail.preorderAdvance) return "Précommande encaissée";
      if (detail.kind === "livePass") return "Part d’un forfait direct";
      if (detail.kind === "liveReplay") return "Part d’une rediffusion";
      return detail.kind === "ticket" ? "Billet vendu" : "Vente encaissée";
    case "COURIER_PAYOUT":
      return "Course payée";
    case "SHIPCASH_REWARD":
      return "ShopCash gagné";
    case "SHIPCASH_CLAWBACK":
      return "ShopCash repris";
    default:
      return "Mouvement";
  }
}
