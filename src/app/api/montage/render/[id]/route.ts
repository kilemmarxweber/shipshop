import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { cancelMediaJob, getMediaJob, waitMediaJob } from "@/lib/product-video/jobs.server";

/**
 * État d'un rendu. `?wait=20&status=RUNNING&progress=40` : attente longue,
 * la réponse part dès que l'état change ou que l'avancement gagne 3 points
 * (20 s au plus).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const url = new URL(req.url);
  const wait = Math.min(20, Math.max(0, Number(url.searchParams.get("wait")) || 0));
  const progress = url.searchParams.get("progress");
  const job = wait
    ? await waitMediaJob(session.user.id, id, {
        waitMs: wait * 1000,
        status: url.searchParams.get("status"),
        progress: progress === null ? null : Number(progress),
      })
    : await getMediaJob(session.user.id, id);
  if (!job) {
    return NextResponse.json({ error: "Vidéo introuvable" }, { status: 404 });
  }
  return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
}

/** Annule un rendu (brouillon abandonné, modèle changé). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const ok = await cancelMediaJob(session.user.id, id);
  if (!ok) {
    return NextResponse.json({ error: "Vidéo introuvable" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
