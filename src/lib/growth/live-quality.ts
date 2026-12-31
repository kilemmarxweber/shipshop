import { AudioPresets, VideoPreset } from "livekit-client";

/** Profils portrait 9:16 — mêmes valeurs que ShipShop/src/live-quality.ts */
export type LiveQualityProfileId = "economy" | "standard" | "high";

export type LiveQualityProfile = {
  id: LiveQualityProfileId;
  label: string;
  width: number;
  height: number;
  frameRate: number;
  maxBitrate: number;
  /** Part gardée des couches basses (économie : on coupe aussi là). */
  lowLayers: number;
};

export const PORTRAIT_SIMULCAST_LOW = new VideoPreset(360, 640, 500_000, 24);
export const PORTRAIT_SIMULCAST_MID = new VideoPreset(540, 960, 1_200_000, 30);
/** Couche du milieu d'un live Full HD : la HD des spectateurs en données mobiles. */
export const PORTRAIT_SIMULCAST_HD = new VideoPreset(720, 1280, 2_000_000, 30);

export const LIVE_QUALITY_PROFILES: Record<
  LiveQualityProfileId,
  LiveQualityProfile
> = {
  economy: {
    id: "economy",
    label: "Économie",
    width: 720,
    height: 1280,
    frameRate: 24,
    maxBitrate: 1_000_000,
    lowLayers: 0.5,
  },
  standard: {
    id: "standard",
    label: "HD",
    width: 720,
    height: 1280,
    frameRate: 30,
    maxBitrate: 2_200_000,
    lowLayers: 1,
  },
  high: {
    id: "high",
    label: "Full HD",
    width: 1080,
    height: 1920,
    frameRate: 30,
    maxBitrate: 3_500_000,
    lowLayers: 1,
  },
};

export const DEFAULT_LIVE_QUALITY: LiveQualityProfileId = "standard";

export function encodingForProfile(profileId: LiveQualityProfileId) {
  const profile = LIVE_QUALITY_PROFILES[profileId];
  return {
    maxBitrate: profile.maxBitrate,
    maxFramerate: profile.frameRate,
    priority: "high" as const,
  };
}

export type LiveFacing = "user" | "environment";
export type LiveQualityChoice = "auto" | LiveQualityProfileId;
export type LiveSoundMode = "voice" | "concert";

/** Réglages caméra et son du diffuseur, le temps du live. */
export type LiveCaptureSettings = {
  facing: LiveFacing;
  choice: LiveQualityChoice;
  sound: LiveSoundMode;
  /** Profil avec lequel la caméra est ouverte. */
  profileId: LiveQualityProfileId;
};
export const LIVE_CAPTURE_START: LiveCaptureSettings = {
  facing: "user",
  choice: "auto",
  sound: "voice",
  profileId: "standard",
};

/** Automatique : Full HD, sauf en données mobiles ou en mode économie. */
export function profileForChoice(
  choice: LiveQualityChoice,
  onMobileData: boolean,
): LiveQualityProfileId {
  if (choice !== "auto") return choice;
  return onMobileData ? "standard" : "high";
}

/** Téléphone ou tablette. */
export function isTouchDevice() {
  return window.matchMedia("(pointer: coarse)").matches;
}

/**
 * Données mobiles ou économiseur du navigateur. Chrome Android le dit ; un
 * iPhone ne dit rien, on évite alors de lui faire payer du Full HD d'office.
 */
export function maybeOnMobileData() {
  const conn = (
    navigator as Navigator & {
      connection?: { type?: string; saveData?: boolean };
    }
  ).connection;
  if (conn?.saveData) return true;
  return conn?.type ? conn.type === "cellular" : isTouchDevice();
}

/**
 * Largeur 9:16 vraiment utile d'une image : l'écran du live est en hauteur, ce
 * qui dépasse sur les côtés est coupé.
 */
export function usableWidth(width: number, height: number) {
  return Math.min(width, (height * 9) / 16);
}

/** Images plus petites envoyées à côté de la grande. */
function videoLayers(profileId: LiveQualityProfileId) {
  const { lowLayers } = LIVE_QUALITY_PROFILES[profileId];
  const middle =
    profileId === "high" ? PORTRAIT_SIMULCAST_HD : PORTRAIT_SIMULCAST_MID;
  return [PORTRAIT_SIMULCAST_LOW, middle].map(
    (preset) =>
      new VideoPreset(
        preset.width,
        preset.height,
        Math.round(preset.encoding.maxBitrate * lowLayers),
        preset.encoding.maxFramerate,
      ),
  );
}

/**
 * Hauteur d'image à demander pour une vidéo affichée en plein cadre (`cover`),
 * en pixels de l'écran. En données mobiles : HD au plus, pour le forfait.
 */
export function viewHeight(input: {
  width: number;
  height: number;
  pixelRatio: number;
  mobileData: boolean;
}) {
  const shown = Math.ceil(
    Math.max(input.height, (input.width * 16) / 9) * input.pixelRatio,
  );
  return Math.max(1, input.mobileData ? Math.min(shown, 1280) : shown);
}

/** Envoi de la caméra. Une image HD n'est jamais envoyée au débit Full HD. */
export function cameraPublishOptions(
  profileId: LiveQualityProfileId,
  filmed: { width?: number; height?: number } | null,
) {
  const short = filmed?.width && filmed.height ? Math.min(filmed.width, filmed.height) : null;
  const sent = profileId === "high" && short && short < 900 ? "standard" : profileId;
  return {
    videoEncoding: encodingForProfile(sent),
    videoSimulcastLayers: videoLayers(sent),
  };
}

/** Données envoyées par heure, au plus (toutes les tailles regardées). */
export function uploadGbPerHour(profileId: LiveQualityProfileId) {
  const bits = videoLayers(profileId).reduce(
    (sum, layer) => sum + layer.encoding.maxBitrate,
    LIVE_QUALITY_PROFILES[profileId].maxBitrate,
  );
  return (bits * 3600) / 8 / 1e9;
}

/**
 * Voix : bruits de fond et écho retirés. Concert : son brut, car ces
 * traitements écrasent la musique (basses coupées, volume qui pompe).
 */
export function micConstraintsFor(mode: LiveSoundMode) {
  const voice = mode === "voice";
  return {
    echoCancellation: voice,
    noiseSuppression: voice,
    autoGainControl: voice,
  };
}

export function micPublishOptions(mode: LiveSoundMode) {
  return mode === "voice"
    ? {}
    : { dtx: false, audioPreset: AudioPresets.musicHighQuality };
}

export const SCREEN_SHARE_QUALITY = {
  width: 720,
  height: 1280,
  frameRate: 15,
  maxBitrate: 2_000_000,
} as const;

/** RoomOptions.publishDefaults alignés mobile. */
export function buildLivePublishDefaults(
  profileId: LiveQualityProfileId = DEFAULT_LIVE_QUALITY,
) {
  return {
    simulcast: true,
    degradationPreference: "maintain-resolution" as const,
    videoEncoding: encodingForProfile(profileId),
    videoSimulcastLayers: [PORTRAIT_SIMULCAST_LOW, PORTRAIT_SIMULCAST_MID],
    screenShareEncoding: {
      maxBitrate: SCREEN_SHARE_QUALITY.maxBitrate,
      maxFramerate: SCREEN_SHARE_QUALITY.frameRate,
    },
    screenShareSimulcastLayers: [
      new VideoPreset(360, 640, 400_000, 10),
      new VideoPreset(540, 960, 900_000, 15),
    ],
  };
}

export function buildLiveRoomOptions(
  profileId: LiveQualityProfileId = DEFAULT_LIVE_QUALITY,
) {
  return {
    // La page branche elle-même ses <video> : LiveKit ne voit pas leur taille,
    // les croyait minuscules et n'envoyait que la plus petite image. Voir
    // askShownSizes (use-live-sfu).
    adaptiveStream: false,
    dynacast: true,
    publishDefaults: buildLivePublishDefaults(profileId),
  };
}

/** Contraintes getUserMedia pour un profil donné. */
export function selfieConstraintsForProfile(
  profileId: LiveQualityProfileId = DEFAULT_LIVE_QUALITY,
  facing: LiveFacing = "user",
) {
  const profile = LIVE_QUALITY_PROFILES[profileId];
  return {
    facingMode: { ideal: facing },
    width: { ideal: profile.width },
    height: { ideal: profile.height },
    aspectRatio: { ideal: 9 / 16 },
    frameRate: { ideal: profile.frameRate, max: profile.frameRate },
  };
}
