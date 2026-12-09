import { isPhoneBackedEmail } from "@/lib/auth-register";
import { looksLikeEmail } from "@/lib/phone";

/**
 * Comptes créés par un réseau qui ne partage pas l'e-mail (TikTok…) :
 * Better Auth leur donne une adresse non routable « …@tiktok.placeholder.invalid ».
 */
const PLACEHOLDER_SUFFIX = ".placeholder.invalid";

export const EMAIL_CLAIM_CODE_TTL_MINUTES = 15;

export function isPlaceholderEmail(email?: string | null) {
  return Boolean(email?.trim().toLowerCase().endsWith(PLACEHOLDER_SUFFIX));
}

/** Réseau qui a ouvert le compte sans e-mail (x@tiktok.placeholder.invalid). */
export function placeholderProvider(email?: string | null) {
  if (!isPlaceholderEmail(email)) return null;
  const domain = email!.trim().toLowerCase().split("@")[1] ?? "";
  const provider = domain.slice(0, -PLACEHOLDER_SUFFIX.length);
  return /^[a-z0-9-]{2,32}$/.test(provider) ? provider : null;
}

/** Vrai si l'adresse du compte est une vraie boîte mail joignable. */
export function hasRealEmail(email?: string | null) {
  if (!email?.trim()) return false;
  return !isPlaceholderEmail(email) && !isPhoneBackedEmail(email);
}

/** E-mail saisi par l'utilisateur, normalisé ; null s'il est inutilisable. */
export function normalizeClaimEmail(raw: string) {
  const email = raw.trim().toLowerCase();
  if (!looksLikeEmail(email)) return null;
  if (isPlaceholderEmail(email) || isPhoneBackedEmail(email)) return null;
  return email;
}

export function emailClaimIdentifier(userId: string) {
  return `email-claim:${userId}`;
}

export function emailClaimAttemptsIdentifier(userId: string) {
  return `email-claim-attempts:${userId}`;
}

/** Valeur stockée : empreinte du code + e-mail visé (le code seul ne suffit pas). */
export function encodeClaim(codeHash: string, email: string) {
  return `${codeHash}|${email}`;
}

export function decodeClaim(value: string) {
  const at = value.indexOf("|");
  if (at < 1) return null;
  return { codeHash: value.slice(0, at), email: value.slice(at + 1) };
}
