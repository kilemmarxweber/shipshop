import {
  isTouchDevice,
  LIVE_QUALITY_PROFILES,
  micConstraintsFor,
  selfieConstraintsForProfile,
  usableWidth,
  type LiveFacing,
  type LiveQualityProfileId,
  type LiveSoundMode,
} from "@/lib/growth/live-quality";

/** Capture du live — le meilleur que la caméra donne, plafonné au profil. */

export type LiveCaptureRequest = {
  profileId: LiveQualityProfileId;
  facing: LiveFacing;
  sound: LiveSoundMode;
};

const DEFAULT_REQUEST: LiveCaptureRequest = {
  profileId: "standard",
  facing: "user",
  sound: "voice",
};

const FRAME_WAIT_MS = 1_500;

/**
 * Taille de l'image telle qu'elle s'affiche. Sur un téléphone tenu droit,
 * getSettings() donne parfois la taille avant rotation : on lit donc l'image.
 */
async function frameSize(track: MediaStreamTrack, changedFrom?: { width: number; height: number }) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  try {
    void video.play().catch(() => undefined);
    const until = Date.now() + FRAME_WAIT_MS;
    for (;;) {
      const size = { width: video.videoWidth, height: video.videoHeight };
      const known = size.width > 0 && size.height > 0;
      const moved =
        !changedFrom || size.width !== changedFrom.width || size.height !== changedFrom.height;
      if (known && moved) return size;
      if (Date.now() > until) return known ? size : null;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  } finally {
    video.srcObject = null;
  }
}

/**
 * Les navigateurs ne comprennent pas tous « 1080×1920 » de la même façon sur un
 * téléphone tenu droit : certains rendent une bande découpée. On mesure
 * l'image reçue ; trop petite, on redemande la même taille en paysage et on
 * garde la meilleure des deux. Une webcam, elle, reste en paysage : rien à
 * gagner.
 */
async function sharpen(track: MediaStreamTrack, profileId: LiveQualityProfileId) {
  if (!isTouchDevice()) return;
  const profile = LIVE_QUALITY_PROFILES[profileId];
  const before = await frameSize(track);
  if (!before || usableWidth(before.width, before.height) >= profile.width * 0.9) return;
  const asked = track.getConstraints();
  const frameRate = { ideal: profile.frameRate, max: profile.frameRate };
  try {
    await track.applyConstraints({
      width: { ideal: profile.height },
      height: { ideal: profile.width },
      frameRate,
    });
    const after = await frameSize(track, before);
    if (
      after &&
      usableWidth(after.width, after.height) > usableWidth(before.width, before.height) * 1.05
    ) {
      return;
    }
    await track.applyConstraints(asked);
  } catch {
    /* le mode négocié au getUserMedia reste en place */
  }
}

async function openCamera(profileId: LiveQualityProfileId, facing: LiveFacing) {
  const ask = (id: LiveQualityProfileId) =>
    navigator.mediaDevices.getUserMedia({
      video: selfieConstraintsForProfile(id, facing),
    });
  const stream = await ask(profileId).catch(() => ask("economy"));
  const [track] = stream.getVideoTracks();
  if (!track) throw new Error("camera unavailable");
  track.contentHint = "detail";
  await sharpen(track, profileId);
  return track;
}

async function openMic(sound: LiveSoundMode) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: micConstraintsFor(sound),
  });
  const [track] = stream.getAudioTracks();
  if (!track) throw new Error("microphone unavailable");
  return track;
}

export async function openSelfieStream(request: LiveCaptureRequest = DEFAULT_REQUEST) {
  const { profileId, facing, sound } = request;
  // Une seule demande d'autorisation pour la caméra et le micro.
  const ask = (id: LiveQualityProfileId) =>
    navigator.mediaDevices.getUserMedia({
      audio: micConstraintsFor(sound),
      video: selfieConstraintsForProfile(id, facing),
    });
  const stream = await ask(profileId).catch(() => ask("economy"));
  const [video] = stream.getVideoTracks();
  if (video) {
    video.contentHint = "detail";
    await sharpen(video, profileId);
  }
  return stream;
}

/**
 * Change de caméra ou de qualité en gardant le micro ouvert. Un téléphone
 * n'ouvre qu'une caméra à la fois : l'ancienne se ferme d'abord, et revient si
 * la nouvelle refuse de s'ouvrir.
 */
export async function reopenCamera(
  stream: MediaStream,
  next: LiveCaptureRequest,
  previous: LiveCaptureRequest,
): Promise<{ stream: MediaStream; facing: LiveFacing }> {
  stream.getVideoTracks().forEach((track) => track.stop());
  let facing = next.facing;
  let track: MediaStreamTrack;
  try {
    track = await openCamera(next.profileId, next.facing);
  } catch {
    facing = previous.facing;
    track = await openCamera(previous.profileId, previous.facing);
  }
  const opened = track.getSettings().facingMode;
  if (opened === "user" || opened === "environment") facing = opened;
  return { stream: new MediaStream([track, ...stream.getAudioTracks()]), facing };
}

/** Change le traitement du son en gardant la caméra ouverte. */
export async function reopenMic(
  stream: MediaStream,
  sound: LiveSoundMode,
  previous: LiveSoundMode,
): Promise<{ stream: MediaStream; sound: LiveSoundMode }> {
  stream.getAudioTracks().forEach((track) => track.stop());
  let used = sound;
  let track: MediaStreamTrack;
  try {
    track = await openMic(sound);
  } catch {
    used = previous;
    track = await openMic(previous);
  }
  return { stream: new MediaStream([...stream.getVideoTracks(), track]), sound: used };
}
