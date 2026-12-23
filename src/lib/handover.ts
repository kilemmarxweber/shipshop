import { qrSvgMarkup } from "@/lib/qr-svg";
/** Payload QR Chip Shop pour remise commande (retrait / livraison). */

export type HandoverQrPayload = {
  v: 1 | 2 | 3;
  /** orderId (v1) */
  o?: string;
  /** shopHandoverId (v2 — un QR par boutique) */
  g?: string;
  /** Numéro de paiement (v3 — un seul QR pour tout le panier) */
  k?: string;
  c: string;
  /** Boutique (absente en v3 : le QR en couvre plusieurs). */
  s: string;
};

export function buildHandoverQrPayload(input: {
  orderId: string;
  code: string;
  shopId: string;
}): string {
  const payload: HandoverQrPayload = {
    v: 1,
    o: input.orderId,
    c: input.code,
    s: input.shopId,
  };
  return JSON.stringify(payload);
}

/**
 * Le code de remise est la preuve que l'acheteur est bien là : seul l'acheteur
 * le reçoit. Boutique et livreur le lisent sur SON téléphone ; s'ils pouvaient
 * le lire dans l'API, ils valideraient une remise sans lui.
 */
export function hideHandoverSecrets<
  T extends { pickupReceipt?: object | null; handover?: object | null },
>(order: T): T {
  return {
    ...order,
    ...(order.pickupReceipt
      ? { pickupReceipt: { ...order.pickupReceipt, code: "", qrPayload: "" } }
      : {}),
    ...(order.handover
      ? { handover: { ...order.handover, code: "", qrPayload: "" } }
      : {}),
  };
}

export function buildShopHandoverQrPayload(input: {
  handoverId: string;
  code: string;
  shopId: string;
}): string {
  const payload: HandoverQrPayload = {
    v: 2,
    g: input.handoverId,
    c: input.code,
    s: input.shopId,
  };
  return JSON.stringify(payload);
}

export function parseHandoverQrPayload(
  raw: string,
): HandoverQrPayload | null {
  const trimmed = raw.trim();
  try {
    const data = JSON.parse(trimmed) as Partial<HandoverQrPayload>;
    if (data.v === 3 && typeof data.k === "string" && typeof data.c === "string") {
      return { v: 3, k: data.k, c: data.c.toUpperCase(), s: "" };
    }
    if (
      data.v === 2 &&
      typeof data.g === "string" &&
      typeof data.c === "string" &&
      typeof data.s === "string"
    ) {
      return { v: 2, g: data.g, c: data.c.toUpperCase(), s: data.s };
    }
    if (
      data.v === 1 &&
      typeof data.o === "string" &&
      typeof data.c === "string" &&
      typeof data.s === "string"
    ) {
      return { v: 1, o: data.o, c: data.c.toUpperCase(), s: data.s };
    }
  } catch {
    // CHIPSHOP2|handoverId|CODE|shopId or CHIPSHOP|orderId|CODE|shopId
  }
  const parts = trimmed.split("|");
  if (parts[0] === "CHIPSHOP2" && parts.length >= 4) {
    return {
      v: 2,
      g: parts[1],
      c: parts[2].toUpperCase(),
      s: parts[3],
    };
  }
  if (parts[0] === "CHIPSHOP" && parts.length >= 4) {
    return {
      v: 1,
      o: parts[1],
      c: parts[2].toUpperCase(),
      s: parts[3],
    };
  }
  return null;
}

/** Image du QR générée chez nous : le code de remise ne part vers aucun tiers. */
export function qrImageUrl(data: string, size = 240) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgMarkup(data, String(size)))}`;
}

/** Fenêtre pour signaler un souci après remise (48 h). */
export const ISSUE_WINDOW_MS = 48 * 60 * 60 * 1000;

export const ISSUE_TYPE_LABELS: Record<string, string> = {
  WRONG_SIZE: "Mauvaise taille",
  WRONG_COLOR: "Mauvaise couleur",
  DEFECT: "Produit défectueux",
  WRONG_PRODUCT: "Mauvais produit",
  OTHER: "Autre problème",
};

export const HANDOVER_CLOSED_STATUSES = [
  "DELIVERED",
  "PICKED_UP",
  "CANCELLED",
  "REFUNDED",
  "FAILED",
] as const;
