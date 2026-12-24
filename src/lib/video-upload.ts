"use client";

/**
 * Envoi d'une vidéo longue d'article (10 min et 1 Go maximum), même logique
 * que l'app : morceaux de 8 Mo, reprise à l'octet près. Après un rechargement
 * de la page, il suffit de rechoisir le même fichier : le serveur reprend là
 * où il en était.
 */
export const LONG_VIDEO_MAX_SECONDS = 600;
export const LONG_VIDEO_MAX_BYTES = 1024 * 1024 * 1024;

export type OwnerLongVideo = {
  id: string;
  status: "UPLOADING" | "QUEUED" | "RUNNING" | "DONE" | "FAILED";
  progress: number;
  error: string | null;
  durationMs: number | null;
  posterUrl: string | null;
  uploadBytes: number | null;
  receivedBytes: number;
};

export type ProductLongVideo = {
  enabled: boolean;
  live?: boolean;
  canManage: boolean;
  video: OwnerLongVideo | null;
};

export type UploadProgress = { sentBytes: number; totalBytes: number };

class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly receivedBytes: number | null = null,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "include", cache: "no-store", ...init });
  } catch {
    throw new UploadError("Connexion perdue. Réessaie.", 0);
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    receivedBytes?: number;
  };
  if (!res.ok) {
    throw new UploadError(
      body.error ?? "Envoi impossible. Réessaie.",
      res.status,
      typeof body.receivedBytes === "number" ? body.receivedBytes : null,
    );
  }
  return body as T;
}

const uploadUrl = (id: string) => `/api/videos/uploads/${encodeURIComponent(id)}`;

export function fetchProductLongVideo(productId: string) {
  return call<ProductLongVideo>(`/api/videos/product/${encodeURIComponent(productId)}`);
}

export function deleteLongVideo(id: string) {
  return call<{ ok: boolean }>(uploadUrl(id), { method: "DELETE" });
}

/** Durée lue par le navigateur ; null s'il ne sait pas lire ce format. */
export function readDurationSeconds(file: File) {
  return new Promise<number | null>((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (value: number | null) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () =>
      done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Envoie (ou reprend) la vidéo puis lance sa préparation. */
export async function uploadLongVideo(opts: {
  productId: string;
  file: File;
  onProgress: (p: UploadProgress) => void;
  signal: { cancelled: boolean; leaving?: boolean };
}) {
  const { file, signal } = opts;
  const size = file.size;
  if (!size) throw new Error("Vidéo vide ou illisible.");
  if (size > LONG_VIDEO_MAX_BYTES) throw new Error("Vidéo trop lourde (1 Go maximum).");

  const opened = await call<{
    upload: { id: string; chunkBytes: number; receivedBytes: number };
  }>("/api/videos/uploads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productId: opts.productId, size }),
  });
  const id = opened.upload.id;
  const chunk = opened.upload.chunkBytes || 8 * 1024 * 1024;
  let offset = opened.upload.receivedBytes;
  let failures = 0;
  opts.onProgress({ sentBytes: offset, totalBytes: size });

  while (offset < size) {
    if (signal.cancelled) {
      // Page quittée : l'envoi reste sur le serveur, à reprendre plus tard.
      if (!signal.leaving) await deleteLongVideo(id).catch(() => undefined);
      return;
    }
    try {
      const res = await call<{ receivedBytes: number }>(`${uploadUrl(id)}?offset=${offset}`, {
        method: "PATCH",
        headers: { "content-type": "application/octet-stream" },
        body: file.slice(offset, offset + chunk),
      });
      offset = res.receivedBytes;
      failures = 0;
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      // Le serveur dit où il en est : on repart de là.
      if (error.status === 409 && error.receivedBytes !== null && failures < 5) {
        failures += 1;
        offset = error.receivedBytes;
        continue;
      }
      if ((error.status !== 0 && error.status < 500) || failures >= 5) throw error;
      failures += 1;
      await sleep(1000 * 2 ** (failures - 1));
      try {
        const state = await call<{ upload: { receivedBytes: number } }>(uploadUrl(id));
        offset = state.upload.receivedBytes;
      } catch {
        /* toujours hors ligne : nouvel essai au tour suivant */
      }
    }
    opts.onProgress({ sentBytes: offset, totalBytes: size });
  }

  await call(`${uploadUrl(id)}/complete`, { method: "POST" });
}
