/**
 * Salle vidéo d'un événement chez LiveKit : entrée caméra (RTMP), jetons des
 * spectateurs et coupure de ceux dont les minutes gratuites sont finies.
 * Remplaçable dans les tests (`setLiveRoom`).
 */
import {
  AccessToken,
  IngressClient,
  IngressInput,
  RoomServiceClient,
} from "livekit-server-sdk";
import { isLiveSfuConfigured } from "@/lib/growth/live-sfu";

export const eventRoom = (eventId: string) => `event-${eventId}`;
export const cameraIdentity = (eventId: string) => `camera-${eventId}`;

export type CameraInput = { id: string; url: string; key: string };

export type LiveRoom = {
  configured(): boolean;
  /** La caméra envoie de l'image en ce moment. */
  cameraOn(eventId: string): Promise<boolean>;
  /** Spectateurs connectés (sans la caméra). */
  viewers(eventId: string): Promise<string[]>;
  kick(eventId: string, identity: string): Promise<void>;
  token(eventId: string, identity: string, name: string, ttlSeconds: number): Promise<{ url: string; token: string }>;
  createInput(eventId: string, title: string, organizer: string): Promise<CameraInput>;
  getInput(inputId: string): Promise<CameraInput | null>;
  removeInput(inputId: string): Promise<void>;
  close(eventId: string): Promise<void>;
};

const credentials = () => {
  const url = process.env.LIVEKIT_URL?.trim() ?? "";
  const key = process.env.LIVEKIT_API_KEY?.trim() ?? "";
  const secret = process.env.LIVEKIT_API_SECRET?.trim() ?? "";
  if (!url || !key || !secret) throw new Error("LiveKit non configuré");
  return { url, api: url.replace(/^ws/, "http"), key, secret };
};
const rooms = () => {
  const { api, key, secret } = credentials();
  return new RoomServiceClient(api, key, secret);
};
const ingresses = () => {
  const { api, key, secret } = credentials();
  return new IngressClient(api, key, secret);
};

/** LiveKit répond par une erreur tant que la salle n'existe pas. */
async function participants(eventId: string) {
  try {
    return await rooms().listParticipants(eventRoom(eventId));
  } catch (error) {
    if (/not.?found|does not exist/i.test(String((error as Error)?.message))) return [];
    throw error;
  }
}

const livekit: LiveRoom = {
  configured: isLiveSfuConfigured,
  async cameraOn(eventId) {
    const camera = (await participants(eventId)).find((row) => row.identity === cameraIdentity(eventId));
    return Boolean(camera?.tracks.length);
  },
  async viewers(eventId) {
    return (await participants(eventId))
      .map((row) => row.identity)
      .filter((identity) => identity !== cameraIdentity(eventId));
  },
  async kick(eventId, identity) {
    // `revokeTokenTs` : le jeton déjà donné ne permet pas de revenir.
    await rooms()
      .removeParticipant(eventRoom(eventId), identity, { revokeTokenTs: BigInt(Math.ceil(Date.now() / 1000)) })
      .catch((error) => {
        if (!/not.?found|does not exist/i.test(String(error?.message))) throw error;
      });
  },
  async token(eventId, identity, name, ttlSeconds) {
    const { url, key, secret } = credentials();
    const token = new AccessToken(key, secret, { identity, name, ttl: ttlSeconds });
    // Spectateur : il reçoit seulement, sans apparaître aux autres (`hidden`) ;
    // le serveur le voit toujours et peut le couper.
    token.addGrant({
      room: eventRoom(eventId),
      roomJoin: true,
      hidden: true,
      canSubscribe: true,
      canPublish: false,
      canPublishData: false,
    });
    return { url, token: await token.toJwt() };
  },
  async createInput(eventId, title, organizer) {
    const info = await ingresses().createIngress(IngressInput.RTMP_INPUT, {
      name: title.slice(0, 80),
      roomName: eventRoom(eventId),
      participantIdentity: cameraIdentity(eventId),
      participantName: organizer,
    });
    return { id: info.ingressId, url: info.url, key: info.streamKey };
  },
  async getInput(inputId) {
    const [info] = await ingresses().listIngress({ ingressId: inputId });
    return info ? { id: info.ingressId, url: info.url, key: info.streamKey } : null;
  },
  async removeInput(inputId) {
    await ingresses()
      .deleteIngress(inputId)
      .catch((error) => {
        if (!/not.?found|does not exist/i.test(String(error?.message))) throw error;
      });
  },
  async close(eventId) {
    await rooms()
      .deleteRoom(eventRoom(eventId))
      .catch((error) => {
        if (!/not.?found|does not exist/i.test(String(error?.message))) throw error;
      });
  },
};

let current: LiveRoom = livekit;
const seen = new Map<string, { at: number; on: boolean }>();

export const liveRoom = () => current;

/** Tests : une fausse salle, ou `null` pour revenir à LiveKit. */
export function setLiveRoom(room: LiveRoom | null) {
  current = room ?? livekit;
  seen.clear();
}

/** Caméra allumée ? Une seule question à LiveKit toutes les 5 s par événement. */
export async function cameraIsOn(eventId: string) {
  const cached = seen.get(eventId);
  if (cached && Date.now() - cached.at < 5_000) return cached.on;
  if (!current.configured()) return false;
  const on = await current.cameraOn(eventId).catch((error) => {
    console.error("[direct] caméra", eventId, error);
    return cached?.on ?? false;
  });
  seen.set(eventId, { at: Date.now(), on });
  return on;
}
