/**
 * Étiquette colis ShipDelivery : format du QR et de la référence manuelle.
 *
 * Le QR porte seulement `SHIPSHOP-PARCEL:<jeton>` : un jeton aléatoire, sans
 * nom, téléphone ni adresse. La référence de secours (SS-XXXX-XXXX) sert quand
 * la caméra ne lit pas le QR. Les deux sont vérifiés côté serveur.
 */

import { randomBytes, randomInt } from "node:crypto";

export const PARCEL_QR_PREFIX = "SHIPSHOP-PARCEL:";

/** Sans 0/O, 1/I/L : lisible et dictable sans confusion. */
export const PARCEL_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;

export type ParcelScan =
  | { kind: "token"; token: string }
  | { kind: "code"; code: string }
  /** QR de remise du client (JSON) : pas l'étiquette du colis. */
  | { kind: "handover" };

/** 192 bits aléatoires, en base64url (32 caractères). */
export function newParcelToken() {
  return randomBytes(24).toString("base64url");
}

export function newParcelCode() {
  let body = "";
  for (let i = 0; i < 8; i += 1) {
    body += PARCEL_CODE_ALPHABET[randomInt(PARCEL_CODE_ALPHABET.length)];
  }
  return `SS-${body.slice(0, 4)}-${body.slice(4)}`;
}

export function parcelQrPayload(token: string) {
  return `${PARCEL_QR_PREFIX}${token}`;
}

/**
 * Lit un scan (QR) ou une saisie manuelle. Tolère minuscules, espaces et
 * tirets manquants pour la référence. Renvoie null si le format est inconnu.
 */
export function parseParcelScan(raw: string): ParcelScan | null {
  const value = raw.trim();
  if (!value || value.length > 300) return null;
  if (value.startsWith("{")) return { kind: "handover" };
  if (value.toUpperCase().startsWith(PARCEL_QR_PREFIX)) {
    const token = value.slice(PARCEL_QR_PREFIX.length).trim();
    return TOKEN_RE.test(token) ? { kind: "token", token } : null;
  }
  const compact = value.toUpperCase().replace(/[\s-]/g, "");
  const body =
    compact.length === 10 && compact.startsWith("SS") ? compact.slice(2) : compact;
  if (body.length !== 8) return null;
  for (const char of body) {
    if (!PARCEL_CODE_ALPHABET.includes(char)) return null;
  }
  return { kind: "code", code: `SS-${body.slice(0, 4)}-${body.slice(4)}` };
}
