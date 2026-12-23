import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canManageProductVideo } from "@/lib/video/access.server";
import {
  appendVideoChunk,
  deleteVideoAsset,
  getVideoUpload,
} from "@/lib/video/jobs.server";
import { VIDEO_CHUNK_BYTES } from "@/lib/video/limits";

type Params = { params: Promise<{ id: string }> };

function failure(result: { error: string; status: number; receivedBytes?: number }) {
  return NextResponse.json(
    { error: result.error, receivedBytes: result.receivedBytes },
    { status: result.status },
  );
}

/** État de l'envoi : octets reçus (reprise), puis avancement du traitement. */
export async function GET(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const result = await getVideoUpload(id, session.user.id);
  if (!result.ok) return failure(result);
  return NextResponse.json({ upload: result.upload });
}

/**
 * Un morceau (8 Mo max) à la position ?offset= (= octets déjà reçus).
 * PATCH comme le protocole tus (et autorisé par le CORS de l'app web).
 */
export async function PATCH(req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const offset = Number(new URL(req.url).searchParams.get("offset"));
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > VIDEO_CHUNK_BYTES) {
    return NextResponse.json({ error: "Morceau trop gros (8 Mo maximum)." }, { status: 413 });
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(await req.arrayBuffer());
  } catch {
    return NextResponse.json({ error: "Morceau incomplet. Réessaie." }, { status: 400 });
  }
  const result = await appendVideoChunk(id, session.user.id, offset, bytes);
  if (!result.ok) return failure(result);
  return NextResponse.json({ receivedBytes: result.receivedBytes });
}

/** Annule l'envoi ou retire la vidéo de l'article. */
export async function DELETE(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const row = await prisma.videoAsset.findUnique({
    where: { id },
    select: { kind: true, ownerUserId: true, productId: true },
  });
  if (!row || row.kind !== "LONG") {
    return NextResponse.json({ error: "Vidéo introuvable." }, { status: 404 });
  }
  if (row.ownerUserId !== session.user.id) {
    const access = row.productId
      ? await canManageProductVideo(session.user.id, row.productId)
      : { ok: false as const };
    if (!access.ok) {
      return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
    }
  }
  await deleteVideoAsset(id);
  return NextResponse.json({ ok: true });
}
