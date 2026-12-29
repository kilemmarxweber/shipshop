"use client";

import { ShipButton } from "@/components/ship-button";
import { iosInlineVideo } from "@/lib/ios-inline-video";
import { createQrReader } from "@/lib/qr-reader";
import { cn } from "@/lib/utils";
import { CameraOff, Loader2, Zap, ZapOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type CameraState = "starting" | "ready" | "denied" | "missing";

async function openRearCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
  });
}

/** Lampe de l'appareil : Chrome Android seulement. */
function torchTrack(stream: MediaStream | null) {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
  return caps?.torch ? track : undefined;
}

/**
 * Cadre caméra qui lit un QR. `onScan` peut revenir plusieurs fois pour le
 * même QR : `paused` arrête la lecture sans éteindre la caméra.
 */
export function QrScanCamera({
  onScan,
  paused = false,
  className,
}: {
  onScan: (value: string) => void;
  paused?: boolean;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onScanRef = useRef(onScan);
  const pausedRef = useRef(paused);
  const [state, setState] = useState<CameraState>("starting");
  const [attempt, setAttempt] = useState(0);
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);

  useEffect(() => {
    onScanRef.current = onScan;
    pausedRef.current = paused;
  });

  useEffect(() => {
    let stopped = false;
    let timer = 0;

    async function start() {
      try {
        const [stream, read] = await Promise.all([openRearCamera(), createQrReader()]);
        const video = videoRef.current;
        if (stopped || !video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        if (stopped) return;
        setHasTorch(Boolean(torchTrack(stream)));
        setState("ready");

        const tick = async () => {
          if (stopped) return;
          if (!pausedRef.current && video.readyState >= 2 && video.videoWidth > 0) {
            const value = await read(video).catch(() => null);
            if (value && !stopped && !pausedRef.current) onScanRef.current(value);
          }
          if (!stopped) timer = window.setTimeout(() => void tick(), 140);
        };
        void tick();
      } catch (error) {
        if (stopped) return;
        const denied = error instanceof DOMException && error.name === "NotAllowedError";
        setState(denied ? "denied" : "missing");
      }
    }

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [attempt]);

  async function toggleTorch() {
    const track = torchTrack(streamRef.current);
    try {
      await track?.applyConstraints({
        advanced: [{ torch: !torch } as unknown as MediaTrackConstraintSet],
      });
      setTorch(!torch);
    } catch {
      setHasTorch(false);
    }
  }

  const failed = state === "denied" || state === "missing";

  return (
    <div
      className={cn(
        "relative grid min-h-[280px] place-items-center overflow-hidden rounded-3xl",
        failed ? "border border-border bg-card" : "bg-black",
        className,
      )}
    >
      <video
        ref={videoRef}
        {...iosInlineVideo}
        muted
        className={cn("absolute inset-0 size-full object-cover", state !== "ready" && "opacity-0")}
      />
      {state === "starting" ? (
        <Loader2 className="relative size-7 animate-spin text-white" aria-label="Ouverture de la caméra" />
      ) : null}
      {state === "ready" ? (
        <>
          <span
            aria-hidden
            className="pointer-events-none relative aspect-square w-[min(68%,260px)] rounded-3xl border-[3px] border-white shadow-[0_0_0_999px_rgba(0,0,0,0.38)]"
          />
          {hasTorch ? (
            <button
              type="button"
              onClick={() => void toggleTorch()}
              aria-pressed={torch}
              aria-label={torch ? "Éteindre la lampe" : "Allumer la lampe"}
              className="absolute right-3 bottom-3 grid size-12 cursor-pointer place-items-center rounded-full bg-black/60 text-white"
            >
              {torch ? <ZapOff className="size-5" /> : <Zap className="size-5" />}
            </button>
          ) : null}
        </>
      ) : null}
      {failed ? (
        <div className="relative flex max-w-sm flex-col items-center gap-3 p-6 text-center">
          <CameraOff className="size-9 text-muted-foreground" />
          <p className="font-extrabold">
            {state === "denied" ? "Caméra bloquée" : "Pas de caméra disponible"}
          </p>
          <p className="text-sm leading-5 text-muted-foreground">
            {state === "denied"
              ? "Autorise la caméra pour Kwetu Shop dans les réglages du navigateur, puis réessaie. Tu peux aussi saisir le code."
              : "Ouvre cette page sur un téléphone, ou saisis le code écrit sous le QR."}
          </p>
          <ShipButton
            label="Réessayer"
            variant="ghost"
            onClick={() => {
              setState("starting");
              setAttempt((n) => n + 1);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
