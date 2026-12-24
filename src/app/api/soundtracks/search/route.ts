import { NextResponse } from "next/server";

import { getSession } from "@/lib/session";
import { GENRE_LABELS, intentForCategory } from "@/lib/sounds/genres";
import { legacyHit, searchLibrary, type LibraryTrack } from "@/lib/sounds/library.server";
import {
  openverseQueries,
  parseSoundQuery,
  rankByQuery,
  type SoundQuery,
} from "@/lib/sounds/match";
import { openverseToken } from "@/lib/sounds/openverse-auth.server";
import { searchOpenverse, type SoundCandidate } from "@/lib/sounds/sources.server";

/** Une source lente ne bloque pas la recherche : 7 s au plus. */
function within<T>(work: Promise<T>, fallback: T, ms = 7_000) {
  return Promise.race([
    work.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

/** ok : la source a répondu ; busy : limite de débit Openverse ; unavailable : panne ou délai. */
type OnlineStatus = "ok" | "busy" | "unavailable";
type OnlineOutcome = { accepted: SoundCandidate[]; status: OnlineStatus };

const UNAVAILABLE: OnlineOutcome = { accepted: [], status: "unavailable" };

/**
 * Résultats Openverse gardés en mémoire : les mêmes recherches (styles,
 * titres d'articles) reviennent souvent et la limite de débit est partagée.
 * 6 h si des sons sont trouvés, 30 min sinon ; jamais les échecs.
 */
const CACHE = new Map<string, { at: number; ttl: number; accepted: SoundCandidate[] }>();
const CACHE_MAX = 300;

function cacheGet(key: string) {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > hit.ttl) {
    CACHE.delete(key);
    return null;
  }
  return hit.accepted;
}

function cacheSet(key: string, accepted: SoundCandidate[]) {
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, {
    at: Date.now(),
    ttl: accepted.length ? 6 * 3_600_000 : 30 * 60_000,
    accepted,
  });
}

/**
 * Openverse : jusqu'à 3 requêtes simples en parallèle (texte tapé, mot
 * corrigé ou complété, style principal du synonyme — voir openverseQueries),
 * fusionnées sans doublon, la requête tapée d'abord.
 */
async function searchOnline(query: SoundQuery): Promise<OnlineOutcome> {
  const key = `${query.instrumental ? "i" : "-"}:${query.terms.join(" ")}`;
  const cached = cacheGet(key);
  if (cached) return { accepted: cached, status: "ok" };

  const queries = openverseQueries(query);
  if (!queries.length) return { accepted: [], status: "ok" };
  const opts = { pageSize: 16, token: await openverseToken() };
  const settled = await Promise.allSettled(queries.map((q) => searchOpenverse(q, opts)));
  const seen = new Set<string>();
  const accepted: SoundCandidate[] = [];
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const hit of result.value.accepted) {
      if (seen.has(hit.sourceKey)) continue;
      seen.add(hit.sourceKey);
      accepted.push(hit);
    }
  }
  if (settled.every((result) => result.status === "rejected")) {
    const busy = settled.some(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof Error &&
        /trop de requêtes/.test(result.reason.message),
    );
    if (busy) console.warn("[soundtracks/search] Openverse : limite de débit atteinte (429)");
    return { accepted: [], status: busy ? "busy" : "unavailable" };
  }
  cacheSet(key, accepted);
  return { accepted, status: "ok" };
}

type Found = { library: LibraryTrack[]; online: SoundCandidate[]; status: OnlineStatus };

/** Bibliothèque et sources en ligne pour un texte, en parallèle, classées. */
async function find(text: string, instrumental: boolean): Promise<Found> {
  const query = parseSoundQuery(text, { instrumental });
  const [library, outcome] = await Promise.all([
    searchLibrary(text, 20, { instrumental }).catch(() => [] as LibraryTrack[]),
    within(searchOnline(query), UNAVAILABLE),
  ]);
  const known = new Set(library.map((track) => track.title.toLowerCase()));
  const fresh = outcome.accepted.filter((hit) => !known.has(hit.title.toLowerCase()));
  return {
    library,
    online: rankByQuery(fresh, (hit) => hit, query, { strict: false }),
    status: outcome.status,
  };
}

/**
 * Rien pour le texte (souvent le titre de l'article, pré-rempli) : sons des
 * deux styles prévus pour la catégorie de la photo (Mode → afro, amapiano…).
 * Présentés comme des suggestions, jamais comme des résultats.
 */
async function categoryFallback(category: string, instrumental: boolean) {
  const genres = intentForCategory(category).genres.slice(0, 2);
  const parts = await Promise.all(genres.map((genre) => find(genre, instrumental)));
  const ids = new Set<string>();
  const keys = new Set<string>();
  const library = parts.flatMap((p) => p.library).filter((t) => !ids.has(t.id) && Boolean(ids.add(t.id)));
  const online = parts
    .flatMap((p) => p.online)
    .filter((h) => !keys.has(h.sourceKey) && Boolean(keys.add(h.sourceKey)));
  if (!library.length && !online.length) return null;
  return {
    found: {
      library,
      online,
      status: parts.some((p) => p.status === "ok") ? "ok" : parts[0].status,
    } satisfies Found,
    genres: genres.map((genre) => GENRE_LABELS[genre]),
  };
}

/**
 * « Chercher un son » à la création d'un article : d'abord la bibliothèque,
 * puis des sons libres en ligne (Openverse) dont la licence, choisie par
 * l'artiste, autorise la vente : CC0 / CC BY. archive.org n'est plus proposé
 * en direct (licences déclarées par n'importe qui, souvent fausses).
 * Recherche intelligente (src/lib/sounds/match) : mot partiel, fautes,
 * mots dans le désordre, synonymes, album ; `instrumental=1` (ou le mot
 * « instrumental », « beat », « sans voix »…) ne garde que les sons sans voix.
 * `category` (catégorie lue sur la photo) : si le texte ne donne rien, des
 * sons des styles de cette catégorie, signalés par `fallback`.
 * `onlineStatus` dit à l'app si la recherche en ligne a pu se faire.
 * `tracks` : les sons de la bibliothèque dans l'ancien format, pour le
 * site et les anciennes versions de l'app.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const q = params.get("q")?.trim().slice(0, 80) ?? "";
  const instrumental = params.get("instrumental") === "1";
  const category = params.get("category")?.trim().slice(0, 40) || null;
  const query = parseSoundQuery(q, { instrumental });
  if (q.length < 2 || (!query.terms.length && !query.instrumental)) {
    return NextResponse.json({
      tracks: [],
      library: [],
      online: [],
      onlineStatus: "ok",
      fallback: null,
    });
  }

  let found = await find(q, instrumental);
  let fallback: { category: string; genres: string[] } | null = null;
  if (!found.library.length && !found.online.length && category) {
    const suggested = await categoryFallback(category, instrumental);
    if (suggested) {
      found = suggested.found;
      fallback = { category, genres: suggested.genres };
    }
  }
  const online = found.online.slice(0, 16).map((hit) => ({
    sourceKey: hit.sourceKey,
    title: hit.title,
    artist: hit.artist,
    album: hit.album ?? null,
    previewUrl: hit.audioUrl,
    creditUrl: hit.creditUrl,
    license: hit.license.label,
    genre: hit.genre,
  }));
  return NextResponse.json({
    tracks: found.library.map(legacyHit),
    library: found.library,
    online,
    onlineStatus: found.status,
    fallback,
  });
}
