/**
 * Rediffusion : la vidéo de l'organisateur, gardée hors du dossier public et
 * lue seulement avec un lien signé, au nom d'un compte qui a payé.
 *
 * L'envoi se fait par morceaux : un concert pèse plusieurs Go et Nginx limite
 * chaque requête à 12 Mo.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { getUploadDirectory } from "@/lib/upload-file.server";

export const REPLAY_CHUNK_BYTES = 8 * 1024 * 1024;
export const REPLAY_MAX_BYTES = 6 * 1024 * 1024 * 1024;
const LINK_MS = 6 * 60 * 60_000;

export const REPLAY_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export class ReplayError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** À côté des uploads, jamais dedans : `/uploads/...` ne peut pas l'atteindre. */
export const replayDirectory = () =>
  path.resolve(/*turbopackIgnore: true*/ `${getUploadDirectory()}-private`, "replays");

export function replayFile(name: string) {
  if (!/^[\w-]+\.(mp4|webm|mov)$/.test(name)) throw new ReplayError(400, "Fichier invalide");
  return path.join(/*turbopackIgnore: true*/ replayDirectory(), name);
}

const partFile = (eventId: string) => {
  if (!/^[\w-]+$/.test(eventId)) throw new ReplayError(400, "Événement invalide");
  return path.join(/*turbopackIgnore: true*/ replayDirectory(), `${eventId}.part`);
};

export async function receivedBytes(eventId: string) {
  return (await stat(/*turbopackIgnore: true*/ partFile(eventId)).catch(() => null))?.size ?? 0;
}

/**
 * Ajoute un morceau à sa place. Le dernier rend le nom du fichier terminé ;
 * une place inattendue renvoie où reprendre.
 */
export async function appendReplayChunk(input: {
  eventId: string;
  offset: number;
  total: number;
  extension: string;
  chunk: Buffer;
}) {
  const { eventId, offset, total, extension, chunk } = input;
  if (!REPLAY_TYPES[extension]) throw new ReplayError(415, "Vidéo MP4, WebM ou MOV seulement");
  if (!Number.isSafeInteger(total) || total <= 0 || total > REPLAY_MAX_BYTES) {
    throw new ReplayError(413, "Vidéo trop lourde (6 Go au plus)");
  }
  if (!chunk.length || chunk.length > REPLAY_CHUNK_BYTES || offset + chunk.length > total) {
    throw new ReplayError(400, "Morceau invalide");
  }
  await mkdir(/*turbopackIgnore: true*/ replayDirectory(), { recursive: true });
  const part = partFile(eventId);
  if (offset === 0) await rm(/*turbopackIgnore: true*/ part, { force: true });
  const received = await receivedBytes(eventId);
  if (offset !== received) throw new ReplayError(409, "Reprendre l’envoi", { received });
  const handle = await open(/*turbopackIgnore: true*/ part, "a");
  try {
    await handle.appendFile(chunk);
  } finally {
    await handle.close();
  }
  if (offset + chunk.length < total) return { received: offset + chunk.length, file: null };
  const file = `${eventId}-${randomBytes(8).toString("hex")}.${extension}`;
  await rename(/*turbopackIgnore: true*/ part, replayFile(file));
  return { received: total, file };
}

export async function removeReplayFile(name: string | null | undefined) {
  if (name) await rm(/*turbopackIgnore: true*/ replayFile(name), { force: true });
}

function sign(payload: string) {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) throw new ReplayError(503, "Rediffusion indisponible");
  return createHmac("sha256", secret).update(`replay:${payload}`).digest("base64url");
}

/** Lien de lecture d'un compte : une balise vidéo n'envoie pas d'en-tête. */
export function replayUrlFor(eventId: string, userId: string, now = Date.now()) {
  const payload = `${eventId}.${userId}.${now + LINK_MS}`;
  return `/api/events/${eventId}/replay?t=${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

/** Le compte d'un lien encore valable pour cet événement, sinon null. */
export function readReplayLink(eventId: string, token: string | null, now = Date.now()) {
  const [body, signature] = (token ?? "").split(".");
  if (!body || !signature) return null;
  const payload = Buffer.from(body, "base64url").toString("utf8");
  const [event, userId, expires] = payload.split(".");
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (event !== eventId || !userId || !(Number(expires) > now)) return null;
  return userId;
}

/** `Range: bytes=…` → bornes dans le fichier ; null : tout le fichier. */
export function byteRange(header: string | null, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) throw new ReplayError(416, "Plage invalide");
  return { start, end };
}
