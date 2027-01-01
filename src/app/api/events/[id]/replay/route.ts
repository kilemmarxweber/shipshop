import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { accessOf, findLiveEvent, isEventStaff } from "@/lib/events/live.server";
import {
  appendReplayChunk,
  byteRange,
  readReplayLink,
  receivedBytes,
  removeReplayFile,
  REPLAY_CHUNK_BYTES,
  REPLAY_TYPES,
  ReplayError,
  replayFile,
} from "@/lib/events/replay.server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";

type Ctx = { params: Promise<{ id: string }> };

function replayHttp(error: unknown) {
  if (error instanceof ReplayError) {
    return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
  }
  console.error("[direct] rediffusion", error);
  return NextResponse.json({ error: "Rediffusion indisponible" }, { status: 500 });
}

async function staffEvent(ctx: Ctx) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  const event = await findLiveEvent((await ctx.params).id);
  if (!event) return { error: NextResponse.json({ error: "Introuvable" }, { status: 404 }) };
  if (!(await isEventStaff(session.user.id, event))) {
    return { error: NextResponse.json({ error: "Réservé à l’organisateur" }, { status: 403 }) };
  }
  return { event };
}

/** Lecture : lien signé `?t=`, et le compte doit toujours avoir payé. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const token = new URL(req.url).searchParams.get("t");
  try {
    // Sans lien : avancement d'un envoi (organisateur).
    if (!token) {
      const auth = await staffEvent(ctx);
      if (auth.error) return auth.error;
      return NextResponse.json({ received: await receivedBytes(id), ready: Boolean(auth.event.replayPath) });
    }
    const userId = readReplayLink(id, token);
    const event = userId ? await findLiveEvent(id) : null;
    if (!userId || !event?.replayPath || !(await accessOf(userId, event))) {
      return NextResponse.json({ error: "Rediffusion réservée à qui a payé" }, { status: 403 });
    }
    const file = replayFile(event.replayPath);
    const info = await stat(/*turbopackIgnore: true*/ file).catch(() => null);
    if (!info) return NextResponse.json({ error: "Vidéo introuvable" }, { status: 404 });
    const range = byteRange(req.headers.get("range"), info.size);
    const stream = createReadStream(/*turbopackIgnore: true*/ file, range ?? undefined);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: range ? 206 : 200,
      headers: {
        "Content-Type": REPLAY_TYPES[event.replayPath.split(".").pop()!] ?? "video/mp4",
        "Content-Length": String(range ? range.end - range.start + 1 : info.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
        ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${info.size}` } : {}),
      },
    });
  } catch (error) {
    return replayHttp(error);
  }
}

/** Un morceau de la vidéo : `?offset=&total=&ext=mp4`. */
export async function PUT(req: Request, ctx: Ctx) {
  const auth = await staffEvent(ctx);
  if (auth.error) return auth.error;
  const params = new URL(req.url).searchParams;
  try {
    if (Number(req.headers.get("content-length") ?? 0) > REPLAY_CHUNK_BYTES) {
      throw new ReplayError(413, "Morceau trop grand");
    }
    const result = await appendReplayChunk({
      eventId: auth.event.id,
      offset: Number(params.get("offset")),
      total: Number(params.get("total")),
      extension: (params.get("ext") ?? "").toLowerCase(),
      chunk: Buffer.from(await req.arrayBuffer()),
    });
    if (result.file) {
      await prisma.event.update({
        where: { id: auth.event.id },
        data: { replayPath: result.file, replayAddedAt: new Date(), liveEnabled: true },
      });
      await removeReplayFile(auth.event.replayPath);
    }
    return NextResponse.json({ received: result.received, ready: Boolean(result.file) });
  } catch (error) {
    return replayHttp(error);
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await staffEvent(ctx);
  if (auth.error) return auth.error;
  await prisma.event.update({ where: { id: auth.event.id }, data: { replayPath: null, replayAddedAt: null } });
  await removeReplayFile(auth.event.replayPath);
  return NextResponse.json({ ok: true });
}
