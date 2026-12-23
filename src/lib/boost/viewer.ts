/**
 * Identité pseudonyme du visiteur et jetons de placement signés.
 *
 * - viewer = HMAC(secret, "u:<userId>" | "i:<installId>" | "a:<ip>|<ua>") :
 *   aucune identité ni adresse en clair dans les tables ShipBoost.
 * - Chaque carte sponsorisée servie reçoit un jeton signé, lié au visiteur.
 *   /api/boost/track refuse un jeton forgé, expiré, rejoué ou envoyé par un
 *   autre visiteur : le client mobile ne peut pas gonfler les statistiques.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function secret() {
  const s =
    process.env.BOOST_SIGNING_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    "";
  if (s.length >= 16) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("BOOST_SIGNING_SECRET (ou BETTER_AUTH_SECRET) manquant");
  }
  return "dev-shipboost-secret-change-me";
}

function hmac(data: string, size = 32) {
  return createHmac("sha256", secret()).update(data).digest("base64url").slice(0, size);
}

export type ViewerIdentity = {
  viewer: string;
  kind: "user" | "install" | "anon";
  userId: string | null;
  platform: "ios" | "android" | "web";
};

const INSTALL_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function viewerHashForUser(userId: string) {
  return hmac(`u:${userId}`);
}

export function viewerHashForInstall(installId: string) {
  return hmac(`i:${installId}`);
}

export function requestPlatform(headers: Headers): ViewerIdentity["platform"] {
  const client = headers.get("x-shipshop-client");
  if (client !== "mobile") return "web";
  const ua = (headers.get("user-agent") ?? "").toLowerCase();
  if (/iphone|ipad|ios|darwin|cfnetwork/.test(ua)) return "ios";
  return "android";
}

export function resolveViewer(
  headers: Headers,
  userId: string | null | undefined,
  ip: string,
): ViewerIdentity {
  const platform = requestPlatform(headers);
  if (userId) {
    return { viewer: viewerHashForUser(userId), kind: "user", userId, platform };
  }
  const install = headers.get("x-shipshop-install-id")?.trim() ?? "";
  if (INSTALL_RE.test(install)) {
    return { viewer: viewerHashForInstall(install), kind: "install", userId: null, platform };
  }
  const ua = (headers.get("user-agent") ?? "").slice(0, 200);
  return { viewer: hmac(`a:${ip}|${ua}`), kind: "anon", userId: null, platform };
}

/* ---------------- Jetons de placement ---------------- */

export type ServeClaims = {
  boostId: string;
  productId: string;
  /** Secondes epoch du placement, à la milliseconde près. */
  servedAt: number;
  /** Position dans le fil de CE visiteur */
  position: number;
  /** Contenus parcourus depuis la précédente apparition (-1 = première) */
  since: number;
  /** N-ième placement de cette campagne pour ce visiteur */
  repeat: number;
};

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function payload(c: ServeClaims, nonce: string) {
  // En millisecondes : arrondie à la seconde, la règle « vue au moins 1 s »
  // acceptait une vue renvoyée presque aussitôt.
  return [c.boostId, c.productId, Math.round(c.servedAt * 1000), c.position, c.since, c.repeat, nonce].join(".");
}

export function signServeToken(viewer: string, claims: ServeClaims) {
  const nonce = randomBytes(6).toString("base64url");
  const body = payload(claims, nonce);
  return `${body}.${hmac(`${body}|${viewer}`, 22)}`;
}

export type VerifiedServe = ServeClaims & { serveId: string };

/** Vérifie signature, visiteur, fraîcheur. Retourne null si le jeton est invalide. */
export function verifyServeToken(
  token: string,
  viewer: string,
  opts: { ttlHours: number; nowMs?: number },
): VerifiedServe | null {
  if (typeof token !== "string" || token.length > 260) return null;
  const parts = token.split(".");
  if (parts.length !== 8) return null;
  const [boostId, productId, servedRaw, posRaw, sinceRaw, repeatRaw, nonce, sig] = parts;
  if (!ID_RE.test(boostId!) || !ID_RE.test(productId!) || !nonce || !sig) return null;
  const body = parts.slice(0, 7).join(".");
  const expected = Buffer.from(hmac(`${body}|${viewer}`, 22));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const served = Number(servedRaw);
  const position = Number(posRaw);
  const since = Number(sinceRaw);
  const repeat = Number(repeatRaw);
  if (![served, position, since, repeat].every(Number.isInteger)) return null;
  // Jetons émis avant ce changement : en secondes (ils expirent d'eux-mêmes).
  const servedAt = served > 1e11 ? served / 1000 : served;
  const now = opts.nowMs ?? Date.now();
  if (servedAt * 1000 > now + 60_000) return null;
  if (now - servedAt * 1000 > opts.ttlHours * 3_600_000) return null;
  return {
    boostId: boostId!,
    productId: productId!,
    servedAt,
    position,
    since,
    repeat,
    // L'identifiant de placement = la signature : unique et non devinable.
    serveId: sig,
  };
}

export function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function hourKey(date = new Date()) {
  return date.toISOString().slice(0, 13);
}
