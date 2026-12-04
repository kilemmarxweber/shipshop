import { NextResponse } from "next/server";
import { z } from "zod";
import { markPushOpened } from "@/lib/notify/engine";
import { getSession } from "@/lib/session";

const schema = z.object({ jobId: z.string().min(1).max(64) });

/** L'utilisateur a touché la notification : seule preuve qu'il l'a vue. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "jobId manquant" }, { status: 400 });
  }
  const ok = await markPushOpened(session.user.id, parsed.data.jobId);
  return NextResponse.json({ ok });
}
