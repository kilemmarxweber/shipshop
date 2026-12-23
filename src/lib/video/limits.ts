/**
 * Limites des vidéos longues (page article, vendeurs) et de l'envoi par
 * morceaux. Fichier pur : utilisable côté serveur comme dans les tests.
 */
/** 10 minutes au plus (une petite marge couvre l'arrondi des conteneurs). */
export const LONG_VIDEO_MAX_MS = 10 * 60_000;
export const LONG_VIDEO_MAX_MS_WITH_SLACK = LONG_VIDEO_MAX_MS + 2_000;
/** 1 Go au plus. */
export const LONG_VIDEO_MAX_BYTES = 1024 * 1024 * 1024;
/** Morceaux de 8 Mo : un réseau mobile qui coupe ne perd qu'un morceau. */
export const VIDEO_CHUNK_BYTES = 8 * 1024 * 1024;
/** Envois inachevés effacés après 24 h sans nouveau morceau. */
export const VIDEO_UPLOAD_ABANDON_MS = 24 * 60 * 60_000;
/** Envois en cours par personne. */
export const VIDEO_UPLOADS_PER_USER = 3;

/** Modération : une image toutes les 10 s, 30 au plus (étalées sur les vidéos longues). */
export const MODERATION_FRAME_EVERY_S = 10;
export const MODERATION_MAX_FRAMES = 30;

export function moderationIntervalSeconds(durationMs: number) {
  const seconds = Math.max(0, durationMs) / 1000;
  return Math.max(MODERATION_FRAME_EVERY_S, Math.ceil(seconds / MODERATION_MAX_FRAMES));
}

export function moderationFrameCount(durationMs: number) {
  const seconds = Math.max(0, durationMs) / 1000;
  return Math.min(
    MODERATION_MAX_FRAMES,
    Math.max(1, Math.ceil(seconds / moderationIntervalSeconds(durationMs))),
  );
}

/** HLS : segments de 6 s, image clé toutes les 2 s (alignées entre qualités). */
export const HLS_SEGMENT_SECONDS = 6;

export function hlsGop(fps: number) {
  return Math.max(1, Math.round(fps * 2));
}
