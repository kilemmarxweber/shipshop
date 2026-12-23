/**
 * Vérification d'une licence auprès de la source d'origine : parties pures
 * (testées dans verify.test.ts). Le réseau est dans verify.server.ts.
 *
 * Openverse n'est qu'un index : la licence qu'il affiche peut être
 * ancienne ou fausse. Un son n'est intégrable qu'après une relecture chez
 * l'hébergeur (SOURCE_VERIFIED). En cas de doute : préécoute et lien vers
 * la page d'origine seulement.
 */
import { acceptLicense, type AcceptedLicense } from "@/lib/sounds/license";

export const VERIFICATION = [
  "UNVERIFIED",
  "SOURCE_VERIFIED",
  "OPENVERSE_ONLY",
  "REJECTED",
  "BLOCKED",
] as const;
export type Verification = (typeof VERIFICATION)[number];

export type ProviderRef =
  | { kind: "jamendo"; id: string }
  | { kind: "wikimedia"; pageId: string }
  | { kind: "wikimedia"; title: string }
  | { kind: "ccmixter"; id: string }
  | { kind: "freesound"; id: string }
  | { kind: "archive"; identifier: string };

function parseUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function hostIs(url: URL, domain: string) {
  const host = url.hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Page d'origine (Openverse `foreign_landing_url`, ou crédit enregistré)
 * → identifiant chez l'hébergeur. null si l'hébergeur n'est pas reconnu.
 */
export function parseProviderRef(landingUrl: string | null | undefined): ProviderRef | null {
  const url = parseUrl(landingUrl);
  if (!url) return null;
  const path = url.pathname;
  if (hostIs(url, "jamendo.com")) {
    const m = /\/track\/(\d{1,12})(?:\/|$)/.exec(path);
    return m ? { kind: "jamendo", id: m[1] } : null;
  }
  if (hostIs(url, "wikimedia.org")) {
    const curid = url.searchParams.get("curid");
    if (curid && /^\d{1,12}$/.test(curid)) return { kind: "wikimedia", pageId: curid };
    const m = /^\/wiki\/(File:.+)$/.exec(path);
    if (m) return { kind: "wikimedia", title: decodeURIComponent(m[1]).replace(/_/g, " ") };
    return null;
  }
  if (hostIs(url, "ccmixter.org")) {
    const m = /\/files\/[^/]+\/(\d{1,12})(?:\/|$)/.exec(path);
    return m ? { kind: "ccmixter", id: m[1] } : null;
  }
  if (hostIs(url, "freesound.org")) {
    const m = /\/sounds\/(\d{1,12})(?:\/|$)/.exec(path);
    return m ? { kind: "freesound", id: m[1] } : null;
  }
  if (hostIs(url, "archive.org")) {
    const m = /^\/details\/([A-Za-z0-9._-]{1,100})(?:\/|$)/.exec(path);
    return m ? { kind: "archive", identifier: m[1] } : null;
  }
  return null;
}

/** Clé enregistrée (jamendo:123, archive:<id>:<fichier>…) → identifiant. */
export function refFromSourceKey(sourceKey: string): ProviderRef | null {
  const [kind, ...rest] = sourceKey.split(":");
  const value = rest.join(":");
  if (kind === "jamendo" && /^\d{1,12}$/.test(value)) return { kind: "jamendo", id: value };
  if (kind === "archive") {
    const identifier = rest[0] ?? "";
    return /^[A-Za-z0-9._-]{1,100}$/.test(identifier) ? { kind: "archive", identifier } : null;
  }
  return null;
}

/**
 * Licence Wikimedia Commons (extmetadata `License`, `LicenseUrl`) : cc0,
 * cc-by-4.0… « pd » (domaine public déclaré) reste refusé, comme partout.
 */
export function wikimediaLicense(meta: {
  License?: string | null;
  LicenseUrl?: string | null;
  Restrictions?: string | null;
}) {
  const code = (meta.License ?? "").trim().toLowerCase();
  if ((meta.Restrictions ?? "").trim()) {
    return { ok: false as const, reason: "restrictions d'usage sur Wikimedia" };
  }
  if (code === "pd" || code.startsWith("pd-")) {
    return { ok: false as const, reason: "domaine public non vérifiable" };
  }
  return acceptLicense({ code: code.replace(/^cc-/, ""), url: meta.LicenseUrl ?? null });
}

/** Même licence (famille et version) des deux côtés. */
export function sameLicense(a: AcceptedLicense, b: AcceptedLicense) {
  return a.code === b.code;
}

/**
 * La licence lue chez l'hébergeur doit être acceptée ET identique à celle
 * qu'affiche Openverse (sinon : changement de licence ou index faux).
 */
export function compareAtSource(
  expected: AcceptedLicense | null,
  atSource: ReturnType<typeof acceptLicense>,
): { ok: true; license: AcceptedLicense } | { ok: false; reason: string } {
  if (!atSource.ok) return { ok: false, reason: `licence à la source : ${atSource.reason}` };
  if (expected && !sameLicense(expected, atSource)) {
    return {
      ok: false,
      reason: `licence différente à la source (${atSource.label} au lieu de ${expected.label})`,
    };
  }
  return { ok: true, license: atSource };
}

/** HTML de Wikimedia (« <a …>Nom</a> ») → texte simple. */
export function plainText(html: string | null | undefined, max = 80) {
  return String(html ?? "")
    .replace(/<span[^>]*display:\s*none[^>]*>.*?<\/span>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
