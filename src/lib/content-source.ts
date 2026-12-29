import { Prisma } from "@/generated/prisma/client";
import {
    MONTAGE_MAX_MS,
    MONTAGE_MAX_SECONDS,
    PRODUCT_CLIP_MOOD,
    SLIDE_MOTIONS,
    type SlideMotion,
} from "@/lib/montage";
import { BRAND, currentBrand } from "@/lib/brand";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSanityClient } from "@/lib/sanity/client";
import {
    isSanityConfigured,
    sanityDataset,
    sanityProjectId,
} from "@/lib/sanity/env";
import {
    appConfigQuery,
    catalogTracksQuery,
    seoDefaultsQuery,
} from "@/lib/sanity/queries";
import {
    SCROLL_AD_DEFAULT_DELAY,
    SCROLL_AD_DEFAULT_VIDEO,
    clampScrollAdDelay,
    parseScrollAdVideos,
    scrollAdLiveVideos,
    type ScrollAdCampaign,
} from "@/lib/scroll-ad";

export type ContentSource = "system" | "sanity";

export type CatalogTrack = {
  id: string;
  title: string;
  artist: string;
  mood: string;
  durationMs: number;
  audioUrl: string;
};

export type NsfwPolicy = {
  forbidden: true;
  humanReview: boolean;
  blockedLabels: string[];
  rejectFr: string;
  rejectEn: string;
  rejectPt: string;
};

export type AppContentConfig = {
  source: ContentSource;
  requestedSource: ContentSource;
  sanityConfigured: boolean;
  projectId: string;
  dataset: string;
  clipSeconds: number;
  clipMs: number;
  maxImages: number;
  motions: SlideMotion[];
  nsfwPolicy: NsfwPolicy;
  catalogTracks: CatalogTrack[];
  experimentId: string | null;
  scrollAd: ScrollAdCampaign;
};

export type SeoDefaults = {
  titleTemplate: string;
  description: string;
  faq: { question: string; answer: string }[];
};

const SYSTEM_SEO: SeoDefaults = {
  titleTemplate: "Kwetu Shop — Marketplace de confiance",
  description:
    "Achetez et vendez en sécurité avec portefeuille Mobile Money prépayé.",
  faq: [],
};

const SYSTEM_NSFW: Omit<NsfwPolicy, "humanReview"> = {
  forbidden: true,
  blockedLabels: [],
  rejectFr: "Contenu pornographique interdit sur Kwetu Shop",
  rejectEn: "Pornographic content is forbidden on Kwetu Shop",
  rejectPt: "Conteúdo pornográfico é proibido no Kwetu Shop",
};

function parseSource(value: string | null | undefined): ContentSource {
  return value?.trim().toLowerCase() === "sanity" ? "sanity" : "system";
}

function clampClipSeconds(value: unknown) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return MONTAGE_MAX_SECONDS;
  return Math.min(120, Math.max(5, Math.round(n)));
}

function clampMaxImages(value: unknown) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 12;
  return Math.min(12, Math.max(1, Math.round(n)));
}

function parseMotions(value: unknown): SlideMotion[] {
  const raw = Array.isArray(value) ? value : SLIDE_MOTIONS;
  const allowed = raw.filter(
    (item): item is SlideMotion =>
      typeof item === "string" &&
      (SLIDE_MOTIONS as readonly string[]).includes(item),
  );
  return allowed.length ? allowed : [...SLIDE_MOTIONS];
}

const DEFAULT_SCROLL_AD: ScrollAdCampaign = {
  enabled: true,
  delaySeconds: SCROLL_AD_DEFAULT_DELAY,
  startsAt: null,
  endsAt: null,
  videos: [{ url: SCROLL_AD_DEFAULT_VIDEO, enabled: true, priority: 1 }],
};

function parseScrollAd(
  row: {
    scrollAdEnabled?: boolean;
    scrollAdDelaySeconds?: number;
    scrollAdStartsAt?: Date | null;
    scrollAdEndsAt?: Date | null;
    scrollAdVideos?: unknown;
  } | null,
): ScrollAdCampaign {
  if (!row) return { ...DEFAULT_SCROLL_AD };
  return {
    enabled: row.scrollAdEnabled !== false,
    delaySeconds: clampScrollAdDelay(row.scrollAdDelaySeconds),
    startsAt: row.scrollAdStartsAt?.toISOString() ?? null,
    endsAt: row.scrollAdEndsAt?.toISOString() ?? null,
    videos: parseScrollAdVideos(row.scrollAdVideos),
  };
}

async function readSwitch() {
  const envSource = parseSource(process.env.CONTENT_SOURCE);
  try {
    const row = await withDbRetry(() =>
      prisma.contentSourceConfig.findUnique({ where: { id: "default" } }),
    );
    return {
      requested: parseSource(row?.source ?? envSource),
      humanReview: Boolean(row?.nsfwReview),
      scrollAd: parseScrollAd(row),
    };
  } catch {
    return {
      requested: envSource,
      humanReview: false,
      scrollAd: { ...DEFAULT_SCROLL_AD },
    };
  }
}

async function systemTracks(): Promise<CatalogTrack[]> {
  try {
    const rows = await withDbRetry(() =>
      prisma.soundtrack.findMany({
        where: {
          isActive: true,
          userId: null,
          mood: { not: PRODUCT_CLIP_MOOD },
        },
        orderBy: { title: "asc" },
        select: {
          id: true,
          title: true,
          artist: true,
          mood: true,
          durationMs: true,
          audioUrl: true,
        },
      }),
    );
    return rows.map((row) => ({ ...row, artist: currentBrand(row.artist) }));
  } catch {
    return [];
  }
}

type SanityAppDoc = {
  montage?: {
    clipSeconds?: number;
    maxImages?: number;
    motions?: string[];
  };
  nsfw?: {
    blockedLabels?: string[];
    rejectFr?: string;
    rejectEn?: string;
    rejectPt?: string;
  };
  experimentId?: string;
};

type SanityTrackDoc = {
  _id: string;
  title?: string;
  artist?: string;
  mood?: string;
  durationMs?: number;
  audioUrl?: string;
};

async function fetchSanityConfig(): Promise<{
  doc: SanityAppDoc | null;
  tracks: CatalogTrack[];
}> {
  const client = getSanityClient();
  if (!client) return { doc: null, tracks: [] };
  try {
    const [doc, rows] = await Promise.all([
      client.fetch<SanityAppDoc | null>(appConfigQuery),
      client.fetch<SanityTrackDoc[]>(catalogTracksQuery),
    ]);
    const tracks = (rows ?? [])
      .filter((row) => row.audioUrl)
      .map((row) => ({
        id: `st-sanity-${row._id}`,
        title: row.title?.trim() || "Sans titre",
        artist: currentBrand(row.artist?.trim() || BRAND),
        mood: row.mood?.trim() || "catalog",
        durationMs: Math.max(0, Math.round(row.durationMs ?? 0)),
        audioUrl: row.audioUrl as string,
      }));
    return { doc: doc ?? null, tracks };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Sanity inaccessible";
    console.error("[content-source] Sanity fetch failed:", message);
    return { doc: null, tracks: [] };
  }
}

async function syncSanityTracks(tracks: CatalogTrack[]) {
  for (const track of tracks) {
    try {
      await withDbRetry(() =>
        prisma.soundtrack.upsert({
          where: { id: track.id },
          create: {
            id: track.id,
            title: track.title,
            artist: track.artist,
            mood: track.mood,
            durationMs: track.durationMs || MONTAGE_MAX_MS,
            audioUrl: track.audioUrl,
            isActive: true,
            userId: null,
          },
          update: {
            title: track.title,
            artist: track.artist,
            mood: track.mood,
            durationMs: track.durationMs || undefined,
            audioUrl: track.audioUrl,
            isActive: true,
          },
        }),
      );
    } catch (error) {
      console.error("[content-source] track sync failed:", track.id, error);
    }
  }
}

export async function getAppConfig(): Promise<AppContentConfig> {
  const { requested, humanReview, scrollAd } = await readSwitch();
  const sanityConfigured = isSanityConfigured();
  const source: ContentSource =
    requested === "sanity" && sanityConfigured ? "sanity" : "system";

  const nsfwPolicy: NsfwPolicy = { ...SYSTEM_NSFW, humanReview };
  const base: AppContentConfig = {
    source,
    requestedSource: requested,
    sanityConfigured,
    projectId: sanityProjectId(),
    dataset: sanityDataset(),
    clipSeconds: MONTAGE_MAX_SECONDS,
    clipMs: MONTAGE_MAX_MS,
    maxImages: 12,
    motions: [...SLIDE_MOTIONS],
    nsfwPolicy,
    catalogTracks: [],
    experimentId: null,
    scrollAd,
  };

  if (source !== "sanity") {
    base.catalogTracks = await systemTracks();
    return base;
  }

  const { doc, tracks } = await fetchSanityConfig();
  if (tracks.length) await syncSanityTracks(tracks);
  const clipSeconds = clampClipSeconds(doc?.montage?.clipSeconds);
  return {
    ...base,
    clipSeconds,
    clipMs: clipSeconds * 1000,
    maxImages: clampMaxImages(doc?.montage?.maxImages),
    motions: parseMotions(doc?.montage?.motions),
    nsfwPolicy: {
      forbidden: true,
      humanReview,
      blockedLabels: (doc?.nsfw?.blockedLabels ?? []).filter(
        (label): label is string =>
          typeof label === "string" && label.trim().length > 0,
      ),
      rejectFr: currentBrand(doc?.nsfw?.rejectFr?.trim() || SYSTEM_NSFW.rejectFr),
      rejectEn: currentBrand(doc?.nsfw?.rejectEn?.trim() || SYSTEM_NSFW.rejectEn),
      rejectPt: currentBrand(doc?.nsfw?.rejectPt?.trim() || SYSTEM_NSFW.rejectPt),
    },
    catalogTracks: tracks.length ? tracks : await systemTracks(),
    experimentId: doc?.experimentId?.trim() || null,
  };
}

export async function getSeoDefaults(): Promise<SeoDefaults> {
  const cfg = await getAppConfig();
  if (cfg.source !== "sanity") return SYSTEM_SEO;
  const client = getSanityClient();
  if (!client) return SYSTEM_SEO;
  try {
    const doc = await client.fetch<{
      titleTemplate?: string;
      description?: string;
      faq?: { question?: string; answer?: string }[];
    } | null>(seoDefaultsQuery);
    return {
      titleTemplate: currentBrand(doc?.titleTemplate?.trim() || SYSTEM_SEO.titleTemplate),
      description: currentBrand(doc?.description?.trim() || SYSTEM_SEO.description),
      faq: (doc?.faq ?? [])
        .filter((item) => item.question && item.answer)
        .map((item) => ({
          question: currentBrand(item.question!.trim()),
          answer: currentBrand(item.answer!.trim()),
        })),
    };
  } catch {
    return SYSTEM_SEO;
  }
}

export async function setContentSource(input: {
  source: ContentSource;
  nsfwReview: boolean;
}) {
  return withDbRetry(() =>
    prisma.contentSourceConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        source: input.source,
        nsfwReview: input.nsfwReview,
      },
      update: {
        source: input.source,
        nsfwReview: input.nsfwReview,
      },
    }),
  );
}

export async function setScrollAdCampaign(input: Partial<ScrollAdCampaign>) {
  const current = (await readSwitch()).scrollAd;
  const next: ScrollAdCampaign = {
    enabled: input.enabled ?? current.enabled,
    delaySeconds: clampScrollAdDelay(
      input.delaySeconds ?? current.delaySeconds,
    ),
    startsAt: input.startsAt === undefined ? current.startsAt : input.startsAt,
    endsAt: input.endsAt === undefined ? current.endsAt : input.endsAt,
    videos: input.videos ?? current.videos,
  };
  if (
    next.startsAt &&
    next.endsAt &&
    Date.parse(next.startsAt) > Date.parse(next.endsAt)
  ) {
    throw new Error("La fin de période doit être après le début");
  }
  const videosJson = next.videos.map((clip) => ({
    url: clip.url,
    enabled: clip.enabled,
    priority: clip.priority,
    ...(clip.eventId ? { eventId: clip.eventId } : {}),
  })) as unknown as Prisma.InputJsonValue;
  return withDbRetry(() =>
    prisma.contentSourceConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        scrollAdEnabled: next.enabled,
        scrollAdDelaySeconds: next.delaySeconds,
        scrollAdStartsAt: next.startsAt ? new Date(next.startsAt) : null,
        scrollAdEndsAt: next.endsAt ? new Date(next.endsAt) : null,
        scrollAdVideos: videosJson,
      },
      update: {
        scrollAdEnabled: next.enabled,
        scrollAdDelaySeconds: next.delaySeconds,
        scrollAdStartsAt: next.startsAt ? new Date(next.startsAt) : null,
        scrollAdEndsAt: next.endsAt ? new Date(next.endsAt) : null,
        scrollAdVideos: videosJson,
      },
    }),
  );
}

export function publicAppConfig(cfg: AppContentConfig) {
  const live = scrollAdLiveVideos(cfg.scrollAd);
  const liveClips = [...cfg.scrollAd.videos]
    .filter((clip) => clip.enabled)
    .sort((a, b) => a.priority - b.priority);
  return {
    source: cfg.source,
    clipMs: cfg.clipMs,
    clipSeconds: cfg.clipSeconds,
    maxImages: cfg.maxImages,
    motions: cfg.motions,
    catalogTracks: cfg.catalogTracks,
    experimentId: cfg.experimentId,
    scrollAdEnabled: live.length > 0,
    scrollAdDelaySeconds: cfg.scrollAd.delaySeconds,
    scrollAdVideos: live,
    scrollAdCtas: liveClips
      .filter((clip) => clip.eventId)
      .map((clip) => ({ url: clip.url, eventId: clip.eventId })),
  };
}
