/**
 * Relecture de la licence chez l'hébergeur d'origine (APIs publiques
 * officielles, jamais de lecture de pages web) :
 * - Wikimedia Commons : API publique (extmetadata) ;
 * - ccMixter : API publique (/api/query) ;
 * - archive.org : API metadata (licence déclarée par la personne qui a mis
 *   en ligne ; une copie d'un son Jamendo doit être vérifiée chez Jamendo) ;
 * - Jamendo : seulement avec JAMENDO_CLIENT_ID ;
 * - Freesound : seulement avec FREESOUND_API_KEY.
 * Sans moyen de vérifier : « OPENVERSE_ONLY » / « UNVERIFIED », donc
 * préécoute et lien vers la source seulement.
 * Les vérifications sont regroupées (un appel par hébergeur et par page de
 * résultats) et gardées 24 h en mémoire.
 */
import { acceptLicense, type AcceptedLicense } from "@/lib/sounds/license";
import { safeFetchJson } from "@/lib/sounds/safe-fetch.server";
import {
  compareAtSource,
  parseProviderRef,
  plainText,
  wikimediaLicense,
  type ProviderRef,
  type Verification,
} from "@/lib/sounds/verify";

export type SourceCheck = {
  status: Extract<Verification, "SOURCE_VERIFIED" | "OPENVERSE_ONLY" | "UNVERIFIED" | "REJECTED">;
  /** Pourquoi le son n'est pas intégrable (affiché sous « Préécoute seulement »). */
  reason: string | null;
  license: AcceptedLicense | null;
  /** Données relues à la source (prioritaires sur celles d'Openverse). */
  title?: string | null;
  artist?: string | null;
  creatorUrl?: string | null;
  sourceUrl?: string | null;
  /** Fichier audio d'origine indiqué par la source. */
  audioUrl?: string | null;
  checkedAt: Date;
};

const CACHE_MS = 24 * 3_600_000;
const cache = new Map<string, { at: number; check: SourceCheck }>();

function refKey(ref: ProviderRef) {
  if (ref.kind === "wikimedia") return "pageId" in ref ? `wikimedia:${ref.pageId}` : `wikimedia:t:${ref.title}`;
  if (ref.kind === "archive") return `archive:${ref.identifier}`;
  return `${ref.kind}:${ref.id}`;
}

function unverified(status: SourceCheck["status"], reason: string): SourceCheck {
  return { status, reason, license: null, checkedAt: new Date() };
}

function verified(
  expected: AcceptedLicense | null,
  atSource: ReturnType<typeof acceptLicense>,
  extra: Omit<SourceCheck, "status" | "reason" | "license" | "checkedAt">,
): SourceCheck {
  const result = compareAtSource(expected, atSource);
  if (!result.ok) return { ...unverified("REJECTED", result.reason), ...extra };
  return { status: "SOURCE_VERIFIED", reason: null, license: result.license, checkedAt: new Date(), ...extra };
}

const https = (url: unknown) => {
  const text = String(url ?? "");
  if (!text) return null;
  return text.replace(/^http:\/\//i, "https://");
};

// ---------- Wikimedia Commons ----------

type WikiPage = {
  pageid?: number;
  title?: string;
  missing?: string;
  imageinfo?: {
    url?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }[];
};

async function checkWikimedia(refs: Extract<ProviderRef, { kind: "wikimedia" }>[]) {
  const out = new Map<string, SourceCheck>();
  const ids = refs.filter((r) => "pageId" in r).map((r) => (r as { pageId: string }).pageId);
  const titles = refs.filter((r) => "title" in r).map((r) => (r as { title: string }).title);
  const calls: Promise<void>[] = [];
  const read = (pages: WikiPage[]) => {
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      const meta = info?.extmetadata ?? {};
      const value = (key: string) => meta[key]?.value ?? null;
      const check = info
        ? verified(null, wikimediaLicense({
            License: value("License"),
            LicenseUrl: value("LicenseUrl"),
            Restrictions: value("Restrictions"),
          }), {
            title: plainText(value("ObjectName") ?? page.title?.replace(/^File:/, "")),
            artist: plainText(value("Artist")) || null,
            sourceUrl: info.descriptionurl ?? null,
            audioUrl: info.url ? info.url.split("?")[0] : null,
          })
        : unverified("REJECTED", "fichier introuvable sur Wikimedia");
      if (page.pageid) out.set(`wikimedia:${page.pageid}`, check);
      if (page.title) out.set(`wikimedia:t:${page.title}`, check);
    }
  };
  const base =
    "https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=extmetadata%7Curl&format=json&formatversion=2";
  if (ids.length) {
    calls.push(
      safeFetchJson<{ query?: { pages?: WikiPage[] } }>(`${base}&pageids=${ids.slice(0, 50).join("%7C")}`).then(
        (json) => read(json.query?.pages ?? []),
      ),
    );
  }
  if (titles.length) {
    const list = titles.slice(0, 50).map(encodeURIComponent).join("%7C");
    calls.push(
      safeFetchJson<{ query?: { pages?: WikiPage[] } }>(`${base}&titles=${list}`).then((json) =>
        read(json.query?.pages ?? []),
      ),
    );
  }
  await Promise.all(calls);
  return out;
}

// ---------- ccMixter ----------

type CcmixterUpload = {
  upload_id?: number;
  upload_name?: string;
  user_name?: string;
  license_url?: string;
  file_page_url?: string;
  artist_page_url?: string;
  files?: { download_url?: string }[];
};

async function checkCcmixter(refs: Extract<ProviderRef, { kind: "ccmixter" }>[]) {
  const out = new Map<string, SourceCheck>();
  const ids = refs.map((r) => r.id).slice(0, 40);
  const json = await safeFetchJson<CcmixterUpload[]>(
    `https://ccmixter.org/api/query?f=json&ids=${ids.join(",")}`,
  );
  for (const row of Array.isArray(json) ? json : []) {
    if (!row.upload_id) continue;
    const download = row.files?.map((f) => https(f.download_url)).find(Boolean) ?? null;
    out.set(
      `ccmixter:${row.upload_id}`,
      verified(null, acceptLicense({ url: row.license_url }), {
        title: plainText(row.upload_name),
        artist: plainText(row.user_name, 60) || null,
        creatorUrl: https(row.artist_page_url),
        sourceUrl: https(row.file_page_url),
        audioUrl: download,
      }),
    );
  }
  return out;
}

// ---------- archive.org ----------

async function checkArchive(ref: Extract<ProviderRef, { kind: "archive" }>) {
  const json = await safeFetchJson<{
    result?: { licenseurl?: string; creator?: string | string[]; source?: string; title?: string };
  }>(`https://archive.org/metadata/${encodeURIComponent(ref.identifier)}/metadata`);
  const meta = json.result;
  if (!meta) return unverified("REJECTED", "fiche introuvable sur archive.org");
  const source = String(meta.source ?? "");
  // Copie d'un son publié ailleurs : la licence d'archive.org n'est qu'une
  // recopie. Elle doit être relue chez l'hébergeur d'origine.
  if (/jamendo\.com/i.test(source) || /^jamendo-/i.test(ref.identifier)) {
    return unverified("UNVERIFIED", "copie d'un son Jamendo : vérification chez Jamendo nécessaire");
  }
  return verified(null, acceptLicense({ url: meta.licenseurl }), {
    title: plainText(meta.title),
    artist: plainText(Array.isArray(meta.creator) ? meta.creator[0] : meta.creator, 60) || null,
    sourceUrl: `https://archive.org/details/${ref.identifier}`,
  });
}

// ---------- Jamendo (clé) ----------

type JamendoTrack = {
  id?: string;
  name?: string;
  artist_name?: string;
  artist_id?: string;
  shareurl?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  license_ccurl?: string;
};

async function checkJamendo(refs: Extract<ProviderRef, { kind: "jamendo" }>[]) {
  const out = new Map<string, SourceCheck>();
  const clientId = process.env.JAMENDO_CLIENT_ID?.trim();
  if (!clientId) {
    for (const ref of refs) {
      out.set(`jamendo:${ref.id}`, unverified("OPENVERSE_ONLY", "licence Jamendo non vérifiable (clé Jamendo absente)"));
    }
    return out;
  }
  const params = new URLSearchParams({ client_id: clientId, format: "json", limit: "50" });
  for (const ref of refs.slice(0, 50)) params.append("id[]", ref.id);
  const json = await safeFetchJson<{ results?: JamendoTrack[] }>(
    `https://api.jamendo.com/v3.0/tracks/?${params}`,
  );
  for (const row of json.results ?? []) {
    if (!row.id) continue;
    out.set(
      `jamendo:${row.id}`,
      verified(null, acceptLicense({ url: row.license_ccurl }), {
        title: plainText(row.name),
        artist: plainText(row.artist_name, 60) || null,
        creatorUrl: row.artist_id ? `https://www.jamendo.com/artist/${row.artist_id}` : null,
        sourceUrl: https(row.shareurl) ?? `https://www.jamendo.com/track/${row.id}`,
        audioUrl: row.audiodownload_allowed === false ? null : https(row.audiodownload),
      }),
    );
  }
  return out;
}

// ---------- Freesound (clé) ----------

async function checkFreesound(ref: Extract<ProviderRef, { kind: "freesound" }>) {
  const key = process.env.FREESOUND_API_KEY?.trim();
  if (!key) return unverified("OPENVERSE_ONLY", "licence Freesound non vérifiable (clé Freesound absente)");
  const json = await safeFetchJson<{ name?: string; username?: string; license?: string; url?: string }>(
    `https://freesound.org/apiv2/sounds/${ref.id}/?fields=name,username,license,url&token=${encodeURIComponent(key)}`,
  );
  return verified(null, acceptLicense({ url: json.license }), {
    title: plainText(json.name),
    artist: plainText(json.username, 60) || null,
    creatorUrl: json.username ? `https://freesound.org/people/${encodeURIComponent(json.username)}/` : null,
    sourceUrl: https(json.url),
  });
}

// ---------- Entrée commune ----------

export type CheckRequest = {
  /** Page d'origine (Openverse foreign_landing_url) ou référence déjà lue. */
  landingUrl?: string | null;
  ref?: ProviderRef | null;
  /** Licence annoncée par Openverse : doit être identique à la source. */
  expected?: AcceptedLicense | null;
};

/**
 * Vérifie plusieurs sons d'un coup (un appel par hébergeur). Rend un
 * résultat par demande, dans le même ordre. Ne lève jamais : un hébergeur
 * injoignable donne « OPENVERSE_ONLY » (non vérifié pour l'instant).
 */
export async function checkAtSource(
  requests: CheckRequest[],
  opts?: { budgetMs?: number },
): Promise<SourceCheck[]> {
  const refs = requests.map((req) => req.ref ?? parseProviderRef(req.landingUrl));
  const found = new Map<string, SourceCheck>();
  const todo = new Map<string, ProviderRef>();
  for (const ref of refs) {
    if (!ref) continue;
    const key = refKey(ref);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) found.set(key, hit.check);
    else todo.set(key, ref);
  }

  const pending = [...todo.values()];
  const byKind = <K extends ProviderRef["kind"]>(kind: K) =>
    pending.filter((ref): ref is Extract<ProviderRef, { kind: K }> => ref.kind === kind);
  const jobs: Promise<Map<string, SourceCheck>>[] = [];
  const wiki = byKind("wikimedia");
  const cc = byKind("ccmixter");
  const jam = byKind("jamendo");
  if (wiki.length) jobs.push(checkWikimedia(wiki));
  if (cc.length) jobs.push(checkCcmixter(cc));
  if (jam.length) jobs.push(checkJamendo(jam));
  for (const ref of byKind("archive")) {
    jobs.push(checkArchive(ref).then((check) => new Map([[refKey(ref), check]])));
  }
  for (const ref of byKind("freesound")) {
    jobs.push(checkFreesound(ref).then((check) => new Map([[refKey(ref), check]])));
  }
  // Chaque résultat est gardé dès qu'il arrive, même après le délai :
  // la recherche suivante en profite.
  const stored = jobs.map((job) =>
    job.then((results) => {
      for (const [key, check] of results) {
        found.set(key, check);
        cache.set(key, { at: Date.now(), check });
      }
    }),
  );
  const budget = opts?.budgetMs ?? 8_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(stored),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, budget);
    }),
  ]);
  clearTimeout(timer);

  return requests.map((req, i) => {
    const ref = refs[i];
    if (!ref) return unverified("OPENVERSE_ONLY", "hébergeur d'origine non reconnu");
    const check = found.get(refKey(ref));
    if (!check) return unverified("OPENVERSE_ONLY", "source injoignable pour l'instant");
    if (check.status !== "SOURCE_VERIFIED" || !req.expected) return check;
    // La licence annoncée par Openverse doit être celle de la source.
    const same = compareAtSource(req.expected, check.license ? { ...check.license } : acceptLicense({}));
    return same.ok ? check : { ...check, status: "REJECTED", reason: same.reason, license: null };
  });
}

export async function checkOneAtSource(request: CheckRequest) {
  const [check] = await checkAtSource([request], { budgetMs: 15_000 });
  return check!;
}
