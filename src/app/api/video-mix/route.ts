import { NextResponse } from "next/server";

import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canManageProductVideo } from "@/lib/video/access.server";
import {
  cancelDraftMixes,
  DraftMixError,
  requestDraftVideoMixes,
} from "@/lib/video-mix/jobs.server";
import { draftVideoMixSchema } from "@/lib/video-mix/schema";

const DRAFT_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Musique mixée dans les vidéos d'un article (éditeur de l'app) :
 *
 *   GET /api/video-mix?productId=<id>&wait=<0..20>
 *
 * Rend les mixages actifs ou finis avec la vidéo d'origine (pour remonter
 * le son ou en changer sans perdre l'origine), l'état et l'avancement.
 * `wait` : attend (20 s au plus) qu'aucun mixage ne soit plus en cours.
 * Réservé à la boutique de l'article.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const url = new URL(req.url);
  const productId = (url.searchParams.get("productId") ?? "").slice(0, 64);
  if (!productId) {
    return NextResponse.json({ error: "Article manquant" }, { status: 400 });
  }
  const access = await canManageProductVideo(session.user.id, productId);
  if (!access.ok) {
    return NextResponse.json({ error: "Accès refusé" }, { status: access.status });
  }
  const waitMs = Math.max(0, Math.min(20, Number(url.searchParams.get("wait")) || 0)) * 1000;
  const until = Date.now() + waitMs;
  const read = () =>
    withDbRetry(() =>
      prisma.videoMix.findMany({
        where: { productId, status: { in: ["QUEUED", "RUNNING", "DONE", "FAILED"] } },
        orderBy: { createdAt: "desc" },
        take: 12,
        select: {
          id: true,
          status: true,
          progress: true,
          originalUrl: true,
          outputUrl: true,
          soundtrackId: true,
          musicStartMs: true,
          musicVolume: true,
          originalVolume: true,
          fadeIn: true,
          fadeOut: true,
          attribution: true,
          error: true,
          updatedAt: true,
        },
      }),
    );
  let mixes = await read();
  while (Date.now() < until && mixes.some((m) => m.status === "QUEUED" || m.status === "RUNNING")) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    mixes = await read();
  }
  return NextResponse.json(
    {
      mixes: mixes.map(({ error, ...mix }) => ({
        ...mix,
        // Message technique gardé pour le serveur ; l'app reçoit un état clair.
        failed: mix.status === "FAILED" ? "Mixage impossible : la vidéo garde sa musique séparée." : null,
        detail: mix.status === "DONE" && error ? error : null,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Studio, au « Suivant » : mixage d'avance du brouillon (article « vidéo
 * seulement » avec musique), pendant la saisie du prix. La publication le
 * reprend s'il correspond (POST /api/products avec videoMix.draftKey).
 *
 *   POST /api/video-mix { draftKey, videos[], soundtrackId, soundStartMs, settings }
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  const parsed = draftVideoMixSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  const { draftKey, videos, soundtrackId, soundStartMs, settings } = parsed.data;
  try {
    const mixes = await requestDraftVideoMixes({
      userId: session.user.id,
      draftKey,
      videos,
      soundtrackId,
      soundStartMs: soundStartMs ?? 0,
      settings: settings ?? null,
    });
    return NextResponse.json({ mixes }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DraftMixError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("[video-mix] brouillon", error);
    return NextResponse.json({ error: "Mixage impossible pour le moment" }, { status: 500 });
  }
}

/**
 * Publication abandonnée, ou son changé dans le studio : mixages d'avance
 * du brouillon annulés.  DELETE /api/video-mix?draftKey=<clé>
 */
export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const draftKey = new URL(req.url).searchParams.get("draftKey") ?? "";
  if (!DRAFT_KEY.test(draftKey)) {
    return NextResponse.json({ error: "Brouillon invalide" }, { status: 400 });
  }
  await cancelDraftMixes(session.user.id, draftKey);
  return NextResponse.json({ ok: true });
}
