/**
 * Licences acceptées pour la bibliothèque de sons : seulement celles qui
 * permettent de poser la musique sur une vidéo de vente.
 *
 * - CC0 : libre.
 * - CC BY : libre, avec crédit (titre, artiste, licence).
 * - Marque du domaine public : refusée (rarement exacte pour un son récent).
 * - Refusées : NC (pas d'usage commercial), ND (pas de modification : une
 *   musique posée sur une vidéo est une adaptation) et SA (la vidéo du
 *   vendeur devrait être partagée sous la même licence).
 */

export type AcceptedLicense = {
  ok: true;
  /** Code stocké : CC0-1.0, PDM-1.0, CC-BY-4.0… */
  code: string;
  /** Texte affiché dans le crédit : « CC BY 4.0 ». */
  label: string;
  url: string;
};

export type RefusedLicense = { ok: false; reason: string };

const CC = "https://creativecommons.org";

function cleanVersion(raw?: string | null) {
  const match = /(\d(?:\.\d)?)/.exec(raw ?? "");
  return match ? match[1]! : null;
}

/**
 * Lit une licence venant d'Openverse (`by`, `cc0`…), d'archive.org (URL) ou
 * d'un fichier (« CC BY 3.0 »). Tout ce qui n'est pas clairement autorisé
 * est refusé.
 */
export function acceptLicense(input: {
  code?: string | null;
  version?: string | null;
  url?: string | null;
}): AcceptedLicense | RefusedLicense {
  const url = (input.url ?? "").trim().toLowerCase();
  const code = (input.code ?? "").trim().toLowerCase().replace(/^cc[\s-]*/, "");
  const text = `${code} ${url}`;

  if (!code && !url) return { ok: false, reason: "licence inconnue" };
  if (/(^|[\s/-])nc([\s/-]|$)|non-?commercial/.test(text)) {
    return { ok: false, reason: "usage commercial interdit (NC)" };
  }
  if (/(^|[\s/-])nd([\s/-]|$)|no-?deriv/.test(text)) {
    return { ok: false, reason: "modification interdite (ND)" };
  }
  if (/(^|[\s/-])sa([\s/-]|$)|share-?alike/.test(text)) {
    return { ok: false, reason: "partage à l'identique imposé (SA)" };
  }
  if (/sampling/.test(text)) {
    return { ok: false, reason: "licence sampling non retenue" };
  }

  if (/publicdomain\/zero|(^|\s)0(\s|$)|^zero/.test(text) || code === "0") {
    return { ok: true, code: "CC0-1.0", label: "CC0", url: `${CC}/publicdomain/zero/1.0/` };
  }
  // « Marque du domaine public » : posée par la personne qui met en ligne,
  // presque toujours à tort sur un enregistrement récent. Refusée.
  if (/publicdomain\/mark|(^|\s)pdm(\s|$)|public domain/.test(text)) {
    return { ok: false, reason: "domaine public non vérifiable" };
  }
  const byUrl = /creativecommons\.org\/licenses\/by\/(\d(?:\.\d)?)/.exec(url);
  if (byUrl || /^by(\s|$)/.test(code)) {
    const version =
      cleanVersion(byUrl?.[1]) ?? cleanVersion(input.version) ?? cleanVersion(code) ?? "4.0";
    return {
      ok: true,
      code: `CC-BY-${version}`,
      label: `CC BY ${version}`,
      url: `${CC}/licenses/by/${version}/`,
    };
  }
  return { ok: false, reason: "licence non reconnue" };
}

/** Le son doit afficher un crédit (titre, artiste, licence). */
export function needsCredit(license?: string | null) {
  return Boolean(license && license.startsWith("CC-BY"));
}

/** « Titre — Artiste · CC BY 4.0 », ou null si aucun crédit n'est requis. */
export function creditLine(track: {
  title: string;
  artist: string;
  license?: string | null;
}) {
  if (!needsCredit(track.license)) return null;
  const version = track.license!.replace(/^CC-BY-/, "");
  return `${track.title} — ${track.artist} · CC BY ${version}`;
}
