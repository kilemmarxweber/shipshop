import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { canManageProductVideo } from "@/lib/video/access.server";
import { videoPipelineMode } from "@/lib/video/flag";
import { createVideoUpload } from "@/lib/video/jobs.server";

/**
 * Ouvre l'envoi d'une vidéo longue (page article, 10 min et 1 Go maximum).
 * Corps : { productId, size }. Rappeler avec le même fichier reprend l'envoi.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  if (videoPipelineMode() === "off") {
    return NextResponse.json(
      { error: "Les vidéos longues arrivent bientôt." },
      { status: 503 },
    );
  }
  const body = (await req.json().catch(() => null)) as {
    productId?: unknown;
    size?: unknown;
  } | null;
  const productId = typeof body?.productId === "string" ? body.productId.trim() : "";
  const size = Number(body?.size);
  if (!productId) {
    return NextResponse.json({ error: "Article manquant." }, { status: 400 });
  }
  const access = await canManageProductVideo(session.user.id, productId);
  if (!access.ok) {
    return NextResponse.json(
      { error: access.status === 404 ? "Article introuvable." : "Accès refusé." },
      { status: access.status },
    );
  }
  const result = await createVideoUpload({
    ownerUserId: session.user.id,
    productId,
    uploadBytes: size,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(
    { upload: result.upload, resumed: result.resumed },
    { status: result.resumed ? 200 : 201 },
  );
}
