import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canManageProductVideo } from "@/lib/video/access.server";
import { videoPipelineMode } from "@/lib/video/flag";

type Params = { params: Promise<{ productId: string }> };

/**
 * Vidéo longue d'un article.
 * - boutique de l'article : dernière vidéo, quel que soit son état (envoi,
 *   préparation, prête, échec) ;
 * - tout le monde : seulement une vidéo prête, et seulement si VIDEO_PIPELINE=on.
 * `enabled` : faux tant que l'interrupteur est coupé (l'app cache le bouton) ;
 * `live` : vrai seulement en « on » (lecteur affiché sur la page article).
 */
export async function GET(_req: Request, { params }: Params) {
  const { productId } = await params;
  const mode = videoPipelineMode();
  const session = await getSession();
  const canManage = session
    ? (await canManageProductVideo(session.user.id, productId)).ok
    : false;
  const select = {
    id: true,
    status: true,
    progress: true,
    error: true,
    durationMs: true,
    width: true,
    height: true,
    hlsUrl: true,
    fallbackUrl: true,
    posterUrl: true,
    uploadBytes: true,
    receivedBytes: true,
  } as const;
  const video = canManage
    ? await prisma.videoAsset.findFirst({
        where: { productId, kind: "LONG" },
        orderBy: { createdAt: "desc" },
        select,
      })
    : mode === "on"
      ? await prisma.videoAsset.findFirst({
          where: { productId, kind: "LONG", status: "DONE" },
          orderBy: { readyAt: "desc" },
          select,
        })
      : null;
  return NextResponse.json(
    { enabled: mode !== "off", live: mode === "on", canManage, video: video ?? null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
