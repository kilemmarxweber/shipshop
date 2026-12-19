type NativeDetector = {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
};
type NativeDetectorClass = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

/** Côté le plus long de l'image analysée par jsQR (au-delà : trop lent). */
const MAX_SIDE = 720;

async function nativeDetector(): Promise<NativeDetector | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: NativeDetectorClass })
    .BarcodeDetector;
  if (!Ctor) return null;
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? ["qr_code"];
    return formats.includes("qr_code") ? new Ctor({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

/**
 * Lecteur de QR pour une vidéo. Détecteur du navigateur s'il existe (Chrome
 * Android) ; sinon décodage en JavaScript : Safari, Firefox et Chrome sous
 * Windows n'ont pas de détecteur.
 */
export async function createQrReader(): Promise<
  (video: HTMLVideoElement) => Promise<string | null>
> {
  const native = await nativeDetector();
  if (native) {
    return async (video) => {
      const [hit] = await native.detect(video);
      return hit?.rawValue?.trim() || null;
    };
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async (video) => {
    if (!ctx) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = jsQR(image.data, image.width, image.height, {
      inversionAttempts: "dontInvert",
    });
    return hit?.data.trim() || null;
  };
}
