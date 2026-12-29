/** Règles du PIN financier, sans base ni requête : testées seules. */
import { createHash } from "node:crypto";

export const PIN_RE = /^\d{4}$/;
export const CHALLENGE_TTL_MS = 2 * 60_000;
/** PIN oublié : délai avant que le nouveau serve. */
export const RESET_DELAY_MS = 24 * 3_600_000;
/** Sorties d'argent suspendues après un changement de numéro ou d'e-mail (réglable par l'admin). */
export const HOLD_HOURS_DEFAULT = 24;
export const HOLD_HOURS_MIN = 1;
export const HOLD_HOURS_MAX = 168;
/** Échéance d'un compte bloqué par l'admin : pas de libération automatique. */
export const BLOCKED_UNTIL = new Date("9999-01-01T00:00:00.000Z");
export const isBlocked = (until: Date) => until.getTime() >= BLOCKED_UNTIL.getTime();

/** Essais comptés depuis le dernier PIN juste → durée de blocage. */
const LOCKS: Record<number, number> = { 5: 15 * 60_000, 7: 3_600_000, 9: 24 * 3_600_000 };
export const DISABLE_AT = 10;
const STEPS = [...Object.keys(LOCKS).map(Number), DISABLE_AT];

export function lockFor(attempt: number, now: Date) {
  const ms = LOCKS[attempt];
  return {
    lockedUntil: ms ? new Date(now.getTime() + ms) : null,
    disabled: attempt >= DISABLE_AT,
  };
}

/** Essais encore permis avant le prochain blocage. */
export function attemptsLeft(failed: number) {
  const next = STEPS.find((step) => step > failed);
  return next ? next - failed : 0;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Refuse les PIN qu'un voleur essaie en premier ; null si le PIN convient. */
export function weakPinReason(pin: string, birthDate?: Date | null) {
  if (!PIN_RE.test(pin)) return "Le code PIN fait 4 chiffres";
  if (/^(\d)\1{3}$/.test(pin)) return "Évitez quatre fois le même chiffre";
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) return "Évitez une suite comme 1234";
  if (birthDate) {
    const day = pad(birthDate.getUTCDate());
    const month = pad(birthDate.getUTCMonth() + 1);
    if ([String(birthDate.getUTCFullYear()), day + month, month + day].includes(pin)) {
      return "Évitez votre date de naissance";
    }
  }
  return null;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

/**
 * Empreinte de la demande autorisée : montant, bénéficiaire, facture… tout ce
 * qui est dans le corps. La clé d'idempotence peut naître après la validation.
 */
export function requestFingerprint(method: string, path: string, body: unknown) {
  const rest =
    body && typeof body === "object" && !Array.isArray(body)
      ? { ...(body as Record<string, unknown>), idempotencyKey: undefined }
      : body;
  return createHash("sha256")
    .update(`${method.toUpperCase()} ${path}\n${JSON.stringify(canonical(rest ?? {}))}`)
    .digest("hex");
}

export type Amount = { currency: string; amountCents: number };
