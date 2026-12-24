"use client";
/* eslint-disable @next/next/no-img-element -- photos d'articles déjà optimisées à l'envoi */

/**
 * Vidéo produit jouée en direct sur le site, à partir de la recette
 * `montage` de l'article : mêmes plans et mêmes transitions que le MP4 et
 * que l'app. Les photos gardent la taille qu'elles ont dans le carrousel
 * (aucun zoom : elles y sont entières). Les textes ne sont pas dessinés ici :
 * la page affiche déjà le titre et le prix.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { isVideoUrl } from "@/lib/media";
import { transitionMs, type MontageSpec } from "@/lib/product-video/build";
import type {
  Focus,
  MontageTransition,
  ShotMotion,
} from "@/lib/product-video/templates";
import { cn } from "@/lib/utils";

const FULL: Focus = { x: 0.5, y: 0.5, zoom: 1 };

/** Mêmes classes que la photo fixe du carrousel (`mediaClass`). */
const PHOTO_CLASS = {
  reel: "ss-reel-fg",
  cover: "ss-reel-fg-cover",
  contain: "absolute inset-0 m-auto max-h-full max-w-full object-contain object-center",
} as const;

type Fit = keyof typeof PHOTO_CLASS;

type Segment = {
  kind: "cut" | "grid" | "end";
  image: number;
  startMs: number;
  endMs: number;
  motion: ShotMotion;
  focus: Focus;
  transition: MontageTransition;
};

/** Recette jouable : bonne version, au moins un plan, photos seulement. */
export function playableMontage(montage: unknown, images: string[]): MontageSpec | null {
  if (!montage || typeof montage !== "object") return null;
  const spec = montage as Partial<MontageSpec>;
  if (spec.v !== 1 || !Array.isArray(spec.cuts) || !spec.cuts.length) return null;
  if (typeof spec.beatMs !== "number") return null;
  if (!images.length || images.some((url) => isVideoUrl(url))) return null;
  return spec as MontageSpec;
}

function timeline(spec: MontageSpec, hasLogo: boolean): Segment[] {
  const list: Segment[] = [];
  if (spec.grid) {
    list.push({
      kind: "grid",
      image: 0,
      startMs: spec.grid.startMs,
      endMs: spec.grid.endMs,
      motion: "zoom-in",
      focus: FULL,
      transition: "cut",
    });
  }
  for (const cut of spec.cuts) list.push({ kind: "cut", ...cut });
  if (spec.endCard) {
    // Sans logo : la photo principale, immobile, termine la vidéo.
    list.push({
      kind: hasLogo ? "end" : "cut",
      image: 0,
      startMs: spec.endCard.startMs,
      endMs: spec.endCard.endMs,
      motion: "still",
      focus: FULL,
      transition: "fade",
    });
  }
  return list.filter((seg) => seg.endMs > seg.startMs);
}

type Box = { w: number; h: number };

export function MontageStage({
  spec,
  images,
  playing,
  logoUrl = null,
  fit = "reel",
  className,
}: {
  spec: MontageSpec;
  images: string[];
  playing: boolean;
  logoUrl?: string | null;
  fit?: Fit;
  className?: string;
}) {
  const segments = useMemo(() => timeline(spec, Boolean(logoUrl)), [logoUrl, spec]);
  const rootRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box>({ w: 0, h: 0 });
  const [pos, setPos] = useState({ index: 0, tick: 0, prev: null as number | null });
  const index = Math.min(pos.index, Math.max(0, segments.length - 1));
  const current = segments[index];

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      setBox((old) =>
        Math.abs(old.w - width) < 0.5 && Math.abs(old.h - height) < 0.5 ? old : { w: width, h: height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !current) return;
    const timer = window.setTimeout(() => {
      setPos((p) => ({
        index: (p.index + 1) % segments.length,
        tick: p.tick + 1,
        prev: p.index,
      }));
    }, current.endMs - current.startMs);
    return () => window.clearTimeout(timer);
  }, [current, playing, segments.length, pos.tick]);

  // Photo suivante chargée d'avance.
  useEffect(() => {
    const next = segments[(index + 1) % Math.max(1, segments.length)];
    const src = next ? images[next.image % Math.max(1, images.length)] : null;
    if (!src) return;
    const img = new Image();
    img.decoding = "async";
    img.src = src;
  }, [images, index, segments]);

  const prev = pos.prev !== null ? segments[pos.prev] : null;

  return (
    <div
      ref={rootRef}
      className={cn("absolute inset-0 flex items-center justify-center overflow-hidden bg-black", className)}
    >
      {box.w > 0 && current ? (
        <div className="relative overflow-hidden" style={{ width: box.w, height: box.h }}>
          {prev ? (
            <Layer
              key={`seg-${pos.tick - 1}`}
              seg={prev}
              images={images}
              box={box}
              look={spec.look}
              logoUrl={logoUrl}
              fit={fit}
              transition="cut"
              transMs={0}
            />
          ) : null}
          <Layer
            key={`seg-${pos.tick}`}
            seg={current}
            images={images}
            box={box}
            look={spec.look}
            logoUrl={logoUrl}
            fit={fit}
            transition={prev ? current.transition : "cut"}
            transMs={prev ? transitionMs(current.transition, spec.beatMs) : 0}
            onEntered={() => setPos((p) => (p.prev === null ? p : { ...p, prev: null }))}
          />
        </div>
      ) : null}
    </div>
  );
}

function enterFrames(transition: MontageTransition): Keyframe[] | null {
  switch (transition) {
    case "fade":
      return [{ opacity: 0 }, { opacity: 1 }];
    case "slide-left":
      return [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }];
    case "slide-up":
      return [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }];
    case "zoom":
      return [
        { opacity: 0, transform: "scale(1.2)" },
        { opacity: 1, transform: "scale(1)" },
      ];
    default:
      return null;
  }
}

function Layer({
  seg,
  images,
  box,
  look,
  logoUrl,
  fit,
  transition,
  transMs,
  onEntered,
}: {
  seg: Segment;
  images: string[];
  box: Box;
  look: MontageSpec["look"];
  logoUrl: string | null;
  fit: Fit;
  transition: MontageTransition;
  transMs: number;
  onEntered?: () => void;
}) {
  const enterRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const enteredRef = useRef(onEntered);

  useEffect(() => {
    enteredRef.current = onEntered;
  });

  // Transition d'entrée, une seule fois par plan.
  useEffect(() => {
    const done = () => enteredRef.current?.();
    if (transition === "cut" || transMs <= 0) {
      done();
      return;
    }
    if (transition === "flash") {
      const anim = flashRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: transMs,
        easing: "ease-out",
        fill: "both",
      });
      if (anim) anim.onfinish = done;
      else done();
      return () => anim?.cancel();
    }
    const frames = enterFrames(transition);
    const anim = frames
      ? enterRef.current?.animate(frames, { duration: transMs, easing: "ease-out", fill: "both" })
      : null;
    if (anim) anim.onfinish = done;
    else done();
    return () => anim?.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- entrée jouée au montage du plan
  }, []);

  return (
    <div ref={enterRef} className="absolute inset-0 overflow-hidden">
      <Canvas seg={seg} images={images} box={box} look={look} logoUrl={logoUrl} fit={fit} />
      <div ref={flashRef} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
    </div>
  );
}

function Canvas({
  seg,
  images,
  box,
  look,
  logoUrl,
  fit,
}: {
  seg: Segment;
  images: string[];
  box: Box;
  look: MontageSpec["look"];
  logoUrl: string | null;
  fit: Fit;
}) {
  const src = images[seg.image % Math.max(1, images.length)] ?? null;
  const warm = look === "warm" ? <div className="absolute inset-0 bg-[rgba(255,140,40,0.08)]" /> : null;

  if (seg.kind === "grid") {
    const gap = Math.max(4, box.w * 0.011);
    const picks = images.slice(0, Math.min(4, images.length));
    const halfW = (box.w - gap * 3) / 2;
    const halfH = (box.h - gap * 3) / 2;
    const cells =
      picks.length >= 4
        ? [0, 1, 2, 3].map((i) => ({
            left: gap + (i % 2) * (halfW + gap),
            top: gap + Math.floor(i / 2) * (halfH + gap),
            width: halfW,
            height: halfH,
          }))
        : [
            { left: gap, top: gap, width: box.w - gap * 2, height: halfH },
            { left: gap, top: gap * 2 + halfH, width: halfW, height: halfH },
            { left: gap * 2 + halfW, top: gap * 2 + halfH, width: halfW, height: halfH },
          ];
    return (
      <div className="absolute inset-0 bg-[#0B0B0B]">
        {cells.map((cell, i) => (
          <img
            key={i}
            src={picks[i % picks.length]}
            alt=""
            draggable={false}
            className="absolute object-cover"
            style={cell}
          />
        ))}
        {warm}
      </div>
    );
  }

  if (seg.kind === "end") {
    const size = box.w * 0.28;
    return (
      <div className="absolute inset-0 bg-[#0B0B0B]">
        {src ? (
          <img
            src={src}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full scale-110 object-cover blur-2xl brightness-[0.4]"
          />
        ) : null}
        {logoUrl ? (
          <img
            src={logoUrl}
            alt=""
            draggable={false}
            className="absolute rounded-full border-4 border-white object-cover"
            style={{
              width: size,
              height: size,
              left: (box.w - size) / 2,
              top: box.h * 0.34 - size / 2,
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#1a1a22]">
      {src ? <img src={src} alt="" draggable={false} className={PHOTO_CLASS[fit]} /> : null}
      {warm}
    </div>
  );
}
