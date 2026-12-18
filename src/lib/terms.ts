import { LEGAL_DOCS } from "@/lib/legal/content";

/** Version des CGU en vigueur (docs/cgu.md → lib/legal/content.ts). */
export const CURRENT_TERMS_VERSION = LEGAL_DOCS.cgu.version;

const VERSION_RE = /^\d{1,3}(\.\d{1,3}){0,2}$/;

export function isTermsVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_RE.test(value);
}

/** « 1.10 » est plus récent que « 1.9 » : comparaison par numéro. */
export function compareTermsVersions(a: string, b: string) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/**
 * À redemander : jamais acceptées (ancien compte, compte créé par un admin)
 * ou version acceptée plus ancienne que celle en vigueur. Une version plus
 * récente (app sortie avant le serveur) reste valable.
 */
export function needsTermsAcceptance(accepted: string | null | undefined) {
  if (!isTermsVersion(accepted)) return true;
  return compareTermsVersions(accepted, CURRENT_TERMS_VERSION) < 0;
}
