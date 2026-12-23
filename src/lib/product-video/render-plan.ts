/**
 * Plan du rendu MP4 (pur, sans ffmpeg) : découpage de la recette en
 * segments à l'image près, mouvements en expressions `zoompan` (copie
 * exacte de `shotTransform`), et graphe ffmpeg. Testé dans
 * product-video.test.ts.
 */
import { MOTION_ZOOM, transitionMs, type MontageSpec } from "./build";
import type { Focus, MontageTransition, ShotMotion } from "./templates";

export const VIDEO_W = 720;
export const VIDEO_H = 1280;
export const VIDEO_FPS = 24;

const FULL: Focus = { x: 0.5, y: 0.5, zoom: 1 };

export const toFrames = (ms: number) => Math.round((ms * VIDEO_FPS) / 1000);

// ─── Plan des segments ───────────────────────────────────────────────

export type SegmentSource =
  | { kind: "image"; image: number }
  | { kind: "grid" }
  | { kind: "end" };

export type RenderSegment = {
  source: SegmentSource;
  /** Première image (frame) du segment dans la vidéo. */
  startF: number;
  /** Images visibles du segment (hors transition de sortie). */
  lenF: number;
  motion: ShotMotion;
  focus: Focus;
  /** Transition à l'entrée du segment et sa durée en images (0 = coupe). */
  transition: MontageTransition;
  transF: number;
};

/**
 * Découpe la recette en segments à l'image près. Une transition d'entrée
 * de N images rallonge d'autant le segment précédent : la vidéo garde
 * exactement la durée de la recette, et chaque plan commence à l'heure
 * prévue (sur le temps de la musique).
 */
export function planSegments(spec: MontageSpec): RenderSegment[] {
  type Row = Omit<RenderSegment, "startF" | "lenF" | "transF"> & {
    startMs: number;
    endMs: number;
  };
  const rows: Row[] = [];
  if (spec.grid) {
    rows.push({
      source: { kind: "grid" },
      startMs: spec.grid.startMs,
      endMs: spec.grid.endMs,
      motion: "zoom-in",
      focus: FULL,
      transition: "cut",
    });
  }
  for (const cut of spec.cuts) {
    rows.push({
      source: { kind: "image", image: cut.image },
      startMs: cut.startMs,
      endMs: cut.endMs,
      motion: cut.motion,
      focus: cut.focus,
      transition: cut.transition,
    });
  }
  if (spec.endCard) {
    rows.push({
      source: { kind: "end" },
      startMs: spec.endCard.startMs,
      endMs: spec.endCard.endMs,
      motion: "still",
      focus: FULL,
      transition: "fade",
    });
  }

  const segments: RenderSegment[] = [];
  for (const row of rows) {
    const startF = toFrames(row.startMs);
    const lenF = toFrames(row.endMs) - startF;
    if (lenF <= 0) continue;
    const prev = segments[segments.length - 1];
    let transF = 0;
    if (prev && row.transition !== "cut") {
      transF = Math.min(
        toFrames(transitionMs(row.transition, spec.beatMs)),
        prev.lenF - 1,
        lenF - 1,
      );
    }
    segments.push({
      source: row.source,
      startF,
      lenF,
      motion: row.motion,
      focus: row.focus,
      transition: transF > 0 ? row.transition : "cut",
      transF: Math.max(0, transF),
    });
  }
  return segments;
}

// ─── Mouvements (copie exacte de shotTransform en expressions ffmpeg) ──

const num = (v: number) => String(Number(v.toFixed(5)));

/**
 * Expressions `zoompan` d'un plan : même grossissement, même centre et même
 * courbe que `shotTransform` (build.ts), image par image.
 */
export function zoompanExpr(motion: ShotMotion, focus: Focus, lenF: number) {
  const p = `clip(on/${Math.max(1, lenF - 1)},0,1)`;
  const e = `((1-cos(PI*${p}))/2)`;
  const grow =
    motion === "zoom-in" || motion === "pan-left" || motion === "pan-up"
      ? e
      : motion === "zoom-out" || motion === "pan-right" || motion === "pan-down"
        ? `(1-${e})`
        : motion === "punch"
          ? `pow(1-min(1,${p}/0.25),2)`
          : null;
  const fz = num(focus.zoom);
  return {
    z: grow ? `${fz}*(1+${MOTION_ZOOM}*${grow})` : fz,
    x: `iw*clip(${num(focus.x)},0.5/zoom,1-0.5/zoom)-iw/zoom/2`,
    y: `ih*clip(${num(focus.y)},0.5/zoom,1-0.5/zoom)-ih/zoom/2`,
  };
}

const XFADE: Record<Exclude<MontageTransition, "cut">, string> = {
  fade: "fade",
  "slide-left": "slideleft",
  "slide-up": "slideup",
  zoom: "zoomin",
  flash: "fadewhite",
};

/**
 * Graphe ffmpeg de la passe BASE. `inputOf(source)` donne l'entrée ffmpeg
 * (image préparée) de chaque segment.
 */
export function buildBaseGraph(input: {
  segments: RenderSegment[];
  inputOf: (source: SegmentSource) => number;
  inputCount: number;
  audioInput: number | null;
  durationMs: number;
  /** Anciennes versions d'ffmpeg sans « zoomin ». */
  noZoomIn?: boolean;
}) {
  const { segments } = input;
  const lines: string[] = [];
  const uses = new Map<number, number>();
  segments.forEach((seg) => {
    const idx = input.inputOf(seg.source);
    uses.set(idx, (uses.get(idx) ?? 0) + 1);
  });
  // Chaque image préparée est décodée une fois puis partagée.
  const labels = new Map<number, string[]>();
  for (const [idx, count] of uses) {
    const outs = Array.from({ length: count }, (_, k) => `p${idx}_${k}`);
    labels.set(idx, outs);
    lines.push(
      count === 1
        ? `[${idx}:v]format=yuv444p[${outs[0]}]`
        : `[${idx}:v]format=yuv444p,split=${count}${outs.map((o) => `[${o}]`).join("")}`,
    );
  }
  segments.forEach((seg, i) => {
    const idx = input.inputOf(seg.source);
    const label = labels.get(idx)!.shift()!;
    const next = segments[i + 1];
    const frames = seg.lenF + (next?.transF ?? 0);
    const { z, x, y } = zoompanExpr(seg.motion, seg.focus, seg.lenF);
    lines.push(
      `[${label}]zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${VIDEO_W}x${VIDEO_H}:fps=${VIDEO_FPS},format=yuv420p,setsar=1[s${i}]`,
    );
  });
  let current = "s0";
  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const out = `c${i}`;
    if (seg.transF <= 0 || seg.transition === "cut") {
      // concat passe en microsecondes : retour à 1/24 pour les fondus suivants.
      lines.push(`[${current}][s${i}]concat=n=2:v=1:a=0,settb=1/${VIDEO_FPS}[${out}]`);
    } else {
      let kind = XFADE[seg.transition];
      if (kind === "zoomin" && input.noZoomIn) kind = "fade";
      lines.push(
        `[${current}][s${i}]xfade=transition=${kind}:duration=${(seg.transF / VIDEO_FPS).toFixed(6)}:offset=${(seg.startF / VIDEO_FPS).toFixed(6)}[${out}]`,
      );
    }
    current = out;
  }
  lines.push(`[${current}]format=yuv420p[vout]`);
  if (input.audioInput !== null) {
    const seconds = input.durationMs / 1000;
    const fadeOut = Math.min(1.5, seconds / 4);
    lines.push(
      `[${input.audioInput}:a]afade=t=in:st=0:d=0.05,afade=t=out:st=${(seconds - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}[aout]`,
    );
  }
  return lines.join(";\n");
}
