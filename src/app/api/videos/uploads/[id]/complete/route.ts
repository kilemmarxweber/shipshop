import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { completeVideoUpload } from "@/lib/video/jobs.server";

type Params = { params: Promise<{ id: string }> };

/** Fin de l'envoi : vérification du fichier, puis traitement en arrière-plan. */
export async function POST(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const result = await completeVideoUpload(id, session.user.id);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, receivedBytes: result.receivedBytes },
      { status: result.status },
    );
  }
  return NextResponse.json({ upload: result.upload });
}
