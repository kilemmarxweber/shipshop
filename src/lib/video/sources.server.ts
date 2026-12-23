/**
 * Versions prêtes des vidéos courtes, retrouvées par leur URL d'origine
 * (celle enregistrée dans l'article, la story…). Rien tant que
 * VIDEO_PIPELINE n'est pas « on » : les lecteurs gardent l'URL d'origine.
 */
import { prisma } from "@/lib/prisma";
import { relativeUploadPathFromUrl } from "@/lib/upload-file.server";
import { DEFAULT_UPLOAD_URL, toPublicUploadPath } from "@/lib/upload-url";
import { videoPipelineMode } from "./flag";
import type { VideoRenditionRecord } from "./jobs.server";

export const VIDEO_SOURCES_MAX_URLS = 100;

export type VideoSourceSet = {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  posterUrl: string | null;
  /** MP4 par qualité, de la plus légère à la plus lourde. */
  mp4: Array<{ label: string; width: number; height: number; url: string; kbps: number }>;
};

function candidatesOf(url: string) {
  const out = new Set<string>([url]);
  const rel = relativeUploadPathFromUrl(url);
  if (rel) {
    out.add(toPublicUploadPath(rel));
    out.add(`${DEFAULT_UPLOAD_URL}/${rel}`);
  }
  return [...out];
}

export async function videoSourcesFor(
  urls: string[],
): Promise<Record<string, VideoSourceSet>> {
  if (videoPipelineMode() !== "on" || !urls.length) return {};
  const wanted = urls.slice(0, VIDEO_SOURCES_MAX_URLS).map((url) => ({
    url,
    candidates: candidatesOf(url),
  }));
  const rows = await prisma.videoAsset.findMany({
    where: {
      kind: "SHORT",
      status: "DONE",
      originalUrl: { in: [...new Set(wanted.flatMap((w) => w.candidates))] },
    },
    select: {
      originalUrl: true,
      durationMs: true,
      width: true,
      height: true,
      posterUrl: true,
      renditions: true,
    },
  });
  const byOriginal = new Map(rows.map((row) => [row.originalUrl, row]));
  const out: Record<string, VideoSourceSet> = {};
  for (const w of wanted) {
    const row = w.candidates.map((c) => byOriginal.get(c)).find(Boolean);
    if (!row) continue;
    const renditions = (Array.isArray(row.renditions) ? row.renditions : []) as unknown as VideoRenditionRecord[];
    const mp4 = renditions
      .filter((r) => r && typeof r.url === "string" && r.url.endsWith(".mp4"))
      .map((r) => ({
        label: r.label,
        width: r.width,
        height: r.height,
        url: r.url,
        kbps: r.videoKbps + (r.audioKbps ?? 0),
      }))
      .sort((a, b) => a.width * a.height - b.width * b.height);
    if (!mp4.length) continue;
    out[w.url] = {
      durationMs: row.durationMs,
      width: row.width,
      height: row.height,
      posterUrl: row.posterUrl,
      mp4,
    };
  }
  return out;
}
