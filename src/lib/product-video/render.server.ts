/**
 * Rendu MP4 d'une vidéo produit avec ffmpeg, à partir de la recette
 * `MontageSpec` (la même que l'aperçu en direct de l'app et du site).
 *
 * - Passe BASE (dès le premier « Suivant ») : photos, mouvements,
 *   transitions, son et image de fin. C'est la partie lourde.
 * - Passe TEXT (à la publication) : titre, prix, badge, appel à l'action et
 *   crédit du son, posés sur la vidéo déjà faite. Passe légère.
 *
 * Pour tenir en 30 s ou moins : photos préparées une fois avec sharp à
 * 1,5 × la taille finale (fond flou + photo entière), 24 images/s,
 * x264 veryfast. Les textes sont des images PNG faites avec sharp et la
 * police libre Poppins (assets/fonts, licence OFL) : pas de souci de police
 * selon la machine.
 */
import { spawn } from "child_process";
import { copyFile, writeFile } from "fs/promises";
import path from "path";
import sharp, { type OverlayOptions } from "sharp";

import { ffmpegBin, resolveFfmpegBin } from "@/lib/ffmpeg.server";
import type { MontageSpec, MontageText } from "./build";
import {
  buildBaseGraph,
  planSegments,
  VIDEO_FPS,
  VIDEO_H,
  VIDEO_W,
  type SegmentSource,
} from "./render-plan";

export { VIDEO_FPS, VIDEO_H, VIDEO_W };

/** Images préparées à 1,5 × la taille finale : zoom net, calcul léger. */
const CANVAS_W = 1080;
const CANVAS_H = 1920;
const BRAND_ORANGE = "#FF6600";
const BRAND_GREEN = "#00C853";
const PROMO_RED = "#FF2D55";
/** Temps maximum d'un rendu (au-delà : arrêt, nouvelle tentative). */
export const RENDER_TIMEOUT_MS = 3 * 60_000;

// ─── Images préparées (sharp) ────────────────────────────────────────

/** Photo en largeur (paysage) : entière sur fond flou ; sinon plein écran. */
export function isWidePhoto(width: number, height: number) {
  return width > 0 && height > 0 && width / height > 1;
}

const WARM: [[number, number, number], [number, number, number], [number, number, number]] = [
  [1.07, 0.04, 0],
  [0.02, 1.0, 0],
  [0, 0, 0.88],
];

async function finish(image: ReturnType<typeof sharp>, look: MontageSpec["look"]) {
  let out = image;
  if (look === "warm") {
    const buffer = await image.toBuffer();
    out = sharp(buffer).recomb(WARM).modulate({ saturation: 1.12 });
  }
  return out.jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}

/**
 * Photo en 9:16, comme sur le mur de l'app : en hauteur ou carrée, elle
 * remplit l'écran (coupée à gauche et à droite si besoin) ; en largeur,
 * elle reste entière sur un fond flou de la même photo (`wide`).
 */
export async function photoCanvas(src: string, look: MontageSpec["look"]) {
  const fitted = await sharp(src, { failOn: "none" })
    .rotate()
    .resize(CANVAS_W, CANVAS_H, { fit: "inside" })
    .toBuffer({ resolveWithObject: true });
  const { width, height } = fitted.info;
  if (!isWidePhoto(width, height)) {
    const data = await finish(
      sharp(src, { failOn: "none" })
        .rotate()
        .resize(CANVAS_W, CANVAS_H, { fit: "cover", position: "centre" }),
      look,
    );
    return { data, wide: false };
  }
  const background = await sharp(fitted.data)
    .resize(CANVAS_W / 4, CANVAS_H / 4, { fit: "cover" })
    .blur(10)
    .modulate({ brightness: 0.55 })
    .resize(CANVAS_W, CANVAS_H)
    .toBuffer();
  const data = await finish(
    sharp(background).composite([
      {
        input: fitted.data,
        left: Math.round((CANVAS_W - width) / 2),
        top: Math.round((CANVAS_H - height) / 2),
      },
    ]),
    look,
  );
  return { data, wide: true };
}

/** Mosaïque d'ouverture : 2 × 2, ou une grande photo et deux petites. */
export async function gridCanvas(srcs: string[], look: MontageSpec["look"]) {
  const gap = 12;
  const cells: { left: number; top: number; width: number; height: number }[] = [];
  const halfW = Math.floor((CANVAS_W - gap * 3) / 2);
  const halfH = Math.floor((CANVAS_H - gap * 3) / 2);
  if (srcs.length >= 4) {
    for (let i = 0; i < 4; i += 1) {
      cells.push({
        left: gap + (i % 2) * (halfW + gap),
        top: gap + Math.floor(i / 2) * (halfH + gap),
        width: halfW,
        height: halfH,
      });
    }
  } else {
    cells.push({ left: gap, top: gap, width: CANVAS_W - gap * 2, height: halfH });
    cells.push({ left: gap, top: gap * 2 + halfH, width: halfW, height: halfH });
    cells.push({ left: gap * 2 + halfW, top: gap * 2 + halfH, width: halfW, height: halfH });
  }
  const tiles = await Promise.all(
    cells.map(async (cell, i) => ({
      input: await sharp(srcs[i % srcs.length]!, { failOn: "none" })
        .rotate()
        .resize(cell.width, cell.height, { fit: "cover" })
        .toBuffer(),
      left: cell.left,
      top: cell.top,
    })),
  );
  return finish(
    sharp({
      create: { width: CANVAS_W, height: CANVAS_H, channels: 3, background: "#0b0b0b" },
    }).composite(tiles),
    look,
  );
}

/** Centre vertical du logo sur l'image de fin (part de la hauteur). */
const END_LOGO_Y = 0.34;
const END_LOGO_SIZE = 300;

/** Image de fin : première photo très floutée et sombre, logo rond de la boutique. */
export async function endCanvas(firstPhoto: string, logo: string | null) {
  const background = await sharp(firstPhoto, { failOn: "none" })
    .rotate()
    .resize(CANVAS_W / 6, CANVAS_H / 6, { fit: "cover" })
    .blur(12)
    .modulate({ brightness: 0.35 })
    .resize(CANVAS_W, CANVAS_H)
    .toBuffer()
    .catch(() =>
      sharp({
        create: { width: CANVAS_W, height: CANVAS_H, channels: 3, background: "#111111" },
      })
        .jpeg()
        .toBuffer(),
    );
  const layers: OverlayOptions[] = [];
  if (logo) {
    const size = END_LOGO_SIZE;
    const mask = Buffer.from(
      `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`,
    );
    try {
      const round = await sharp(logo, { failOn: "none" })
        .rotate()
        .resize(size, size, { fit: "cover" })
        .ensureAlpha()
        .composite([{ input: mask, blend: "dest-in" }])
        .png()
        .toBuffer();
      const ring = Buffer.from(
        `<svg width="${size + 16}" height="${size + 16}"><circle cx="${size / 2 + 8}" cy="${size / 2 + 8}" r="${size / 2 + 4}" fill="none" stroke="white" stroke-width="8"/></svg>`,
      );
      const top = Math.round(CANVAS_H * END_LOGO_Y - size / 2);
      const left = Math.round((CANVAS_W - size) / 2);
      layers.push({ input: round, left, top });
      layers.push({ input: ring, left: left - 8, top: top - 8 });
    } catch {
      // Logo illisible : image de fin sans logo.
    }
  }
  return sharp(background).composite(layers).jpeg({ quality: 88 }).toBuffer();
}

// ─── ffmpeg ──────────────────────────────────────────────────────────

let majorCache: number | null = null;

/** Version majeure d'ffmpeg (syntaxe du fichier de graphe, transitions). */
async function ffmpegMajor(bin: string) {
  if (majorCache !== null) return majorCache;
  const text = await new Promise<string>((resolve) => {
    const child = spawn(/*turbopackIgnore: true*/ bin, ["-hide_banner", "-version"], {
      windowsHide: true,
    });
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("error", () => resolve(""));
    child.on("close", () => resolve(out));
  });
  const match = /version\s+n?(\d+)\./i.exec(text);
  majorCache = match ? Number(match[1]) : 6;
  return majorCache;
}

/** Lance ffmpeg avec suivi de l'avancement (0 → 1) et arrêt immédiat. */
function runWithProgress(
  bin: string,
  args: string[],
  opts: {
    durationMs: number;
    signal?: AbortSignal;
    onProgress?: (ratio: number) => void;
    timeoutMs: number;
  },
) {
  return new Promise<void>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error("Rendu annulé"));
      return;
    }
    const child = spawn(/*turbopackIgnore: true*/ bin, args, { windowsHide: true });
    let stderr = "";
    let buffer = "";
    let settled = false;
    const done = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      done(new Error("Rendu annulé"));
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(new Error("Rendu trop long"));
    }, opts.timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const match = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
        if (match && opts.onProgress) {
          const ratio = Number(match[1]) / 1000 / opts.durationMs;
          if (Number.isFinite(ratio)) opts.onProgress(Math.max(0, Math.min(1, ratio)));
        }
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.on("error", (error) => done(error));
    child.on("close", (code) => {
      if (code === 0) done();
      else done(new Error(stderr.trim().split("\n").slice(0, 3).join(" ").slice(0, 600) || `ffmpeg ${code}`));
    });
  });
}

async function graphArgs(bin: string, graphPath: string) {
  const major = await ffmpegMajor(bin);
  return major >= 7 ? ["-/filter_complex", graphPath] : ["-filter_complex_script", graphPath];
}

const VIDEO_CODEC = [
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-profile:v",
  "high",
  "-pix_fmt",
  "yuv420p",
  "-g",
  String(VIDEO_FPS * 2),
  "-r",
  String(VIDEO_FPS),
  "-maxrate",
  "1100k",
  "-bufsize",
  "2200k",
];

// ─── Passe BASE ──────────────────────────────────────────────────────

export type BaseRenderInput = {
  spec: MontageSpec;
  /** Fichiers locaux des photos, dans l'ordre de l'article. */
  imagePaths: string[];
  audio: { path: string; startMs: number } | null;
  logoPath: string | null;
  workDir: string;
  outPath: string;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
  timeoutMs?: number;
};

export async function renderBase(input: BaseRenderInput) {
  const started = Date.now();
  const { spec } = input;
  if (!input.imagePaths.length) throw new Error("Aucune photo");
  const bin = (await resolveFfmpegBin()) || ffmpegBin();
  const segments = planSegments(spec);
  if (!segments.length) throw new Error("Recette vide");

  // Images préparées, une seule fois chacune, en parallèle.
  const keys: string[] = [];
  const keyOf = (source: SegmentSource) =>
    source.kind === "image" ? `image:${Math.min(source.image, input.imagePaths.length - 1)}` : source.kind;
  for (const seg of segments) {
    const key = keyOf(seg.source);
    if (!keys.includes(key)) keys.push(key);
  }
  /** Photos en largeur, montrées entières (pas de zoom). */
  const wideKeys = new Set<string>();
  const files = await Promise.all(
    keys.map(async (key, i) => {
      if (input.signal?.aborted) throw new Error("Rendu annulé");
      let data: Buffer;
      if (key === "grid") {
        const images = (spec.grid?.images ?? [0])
          .map((idx) => input.imagePaths[idx])
          .filter((src): src is string => Boolean(src));
        data = await gridCanvas(images, spec.look);
      } else if (key === "end") {
        data = await endCanvas(input.imagePaths[0]!, input.logoPath);
      } else {
        // Photo illisible : remplacée par une autre photo de l'article.
        const index = Number(key.split(":")[1]);
        const order = [index, ...input.imagePaths.keys()].filter((v, k, list) => list.indexOf(v) === k);
        let made: { data: Buffer; wide: boolean } | null = null;
        for (const candidate of order) {
          try {
            made = await photoCanvas(input.imagePaths[candidate]!, spec.look);
            break;
          } catch {
            // essayer la photo suivante
          }
        }
        if (!made) throw new Error("Photos illisibles");
        if (made.wide) wideKeys.add(key);
        data = made.data;
      }
      const file = path.join(input.workDir, `canvas-${i}.jpg`);
      await writeFile(file, data);
      return file;
    }),
  );
  const prepareMs = Date.now() - started;

  const args = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"];
  for (const file of files) args.push("-i", file);
  let audioInput: number | null = null;
  if (input.audio) {
    audioInput = files.length;
    args.push(
      "-ss",
      (Math.max(0, input.audio.startMs) / 1000).toFixed(3),
      "-t",
      (spec.durationMs / 1000).toFixed(3),
      "-i",
      input.audio.path,
    );
  }
  const major = await ffmpegMajor(bin);
  const graph = buildBaseGraph({
    // Photo montrée entière : immobile, rien n'est coupé sur les côtés.
    segments: segments.map((seg) =>
      wideKeys.has(keyOf(seg.source))
        ? { ...seg, motion: "still" as const, focus: { x: 0.5, y: 0.5, zoom: 1 } }
        : seg,
    ),
    inputOf: (source) => keys.indexOf(keyOf(source)),
    inputCount: files.length,
    audioInput,
    durationMs: spec.durationMs,
    noZoomIn: major < 5,
  });
  const graphPath = path.join(input.workDir, "base.graph");
  await writeFile(graphPath, graph);
  args.push(...(await graphArgs(bin, graphPath)), "-map", "[vout]");
  if (audioInput !== null) {
    args.push("-map", "[aout]", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "44100");
  }
  args.push(
    ...VIDEO_CODEC,
    "-crf",
    "27",
    "-t",
    (spec.durationMs / 1000).toFixed(3),
    "-movflags",
    "+faststart",
    input.outPath,
  );
  await runWithProgress(bin, args, {
    durationMs: spec.durationMs,
    signal: input.signal,
    onProgress: input.onProgress,
    timeoutMs: input.timeoutMs ?? RENDER_TIMEOUT_MS,
  });
  return { prepareMs, totalMs: Date.now() - started, segments: segments.length };
}

// ─── Passe TEXT ──────────────────────────────────────────────────────

const FONT_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "assets", "fonts");
const FONTS = {
  extrabold: { file: "Poppins-ExtraBold.ttf", name: "Poppins ExtraBold" },
  bold: { file: "Poppins-Bold.ttf", name: "Poppins Bold" },
  semibold: { file: "Poppins-SemiBold.ttf", name: "Poppins SemiBold" },
} as const;

function escapeMarkup(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function textLayer(
  text: string,
  opts: { font: keyof typeof FONTS; size: number; color: string; width: number; align?: "left" | "centre" },
) {
  const font = FONTS[opts.font];
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${opts.color}">${escapeMarkup(text)}</span>`,
      font: `${font.name} ${opts.size}`,
      fontfile: path.join(FONT_DIR, font.file),
      width: opts.width,
      align: opts.align ?? "centre",
      wrap: "word",
      rgba: true,
      spacing: Math.round(opts.size * 0.05),
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Texte blanc avec ombre douce, lisible sur n'importe quelle photo. */
async function shadowText(
  text: string,
  opts: { font: keyof typeof FONTS; size: number; width: number; opacity?: number },
) {
  const white = await textLayer(text, { ...opts, color: "#FFFFFF" });
  const black = await textLayer(text, { ...opts, color: "#000000" });
  const pad = 14;
  const width = white.width + pad * 2;
  const height = white.height + pad * 2;
  const shadow = await sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: black.data, left: pad, top: pad + 3 }])
    .png()
    .toBuffer();
  const blurred = await sharp(shadow).blur(5).png().toBuffer();
  // Ombre posée deux fois : plus dense, le texte reste lisible sur du blanc.
  let data = await sharp(blurred)
    .composite([
      { input: blurred, left: 0, top: 0 },
      { input: white.data, left: pad, top: pad },
    ])
    .png()
    .toBuffer();
  if (opts.opacity && opts.opacity < 1) {
    const raw = await sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 3; i < raw.data.length; i += 4) {
      raw.data[i] = Math.round(raw.data[i]! * opts.opacity);
    }
    data = await sharp(raw.data, {
      raw: { width: raw.info.width, height: raw.info.height, channels: 4 },
    })
      .png()
      .toBuffer();
  }
  return { data, width, height };
}

/** Étiquette (prix, badge) : texte sur une pastille de couleur. */
async function pill(
  text: string,
  opts: { font: keyof typeof FONTS; size: number; color: string; background: string },
) {
  const label = await textLayer(text, { ...opts, width: 640 });
  const padX = Math.round(opts.size * 0.6);
  const padY = Math.round(opts.size * 0.18);
  const width = label.width + padX * 2;
  const height = label.height + padY * 2;
  const shape = Buffer.from(
    `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${Math.round(height / 2)}" fill="${opts.background}"/></svg>`,
  );
  const data = await sharp(shape)
    .composite([{ input: label.data, left: padX, top: padY }])
    .png()
    .toBuffer();
  return { data, width, height };
}

export type TextOverlay = {
  data: Buffer;
  x: number;
  y: number;
  startMs: number;
  endMs: number;
};

const SAFE_TOP = 150;
/** Bas de l'écran réservé aux boutons des réseaux (TikTok, Status…). */
const BOTTOM_BLOCK = 1280 - 300;

/** Images des textes de la recette, placées sur l'écran 720 × 1280. */
export async function textOverlays(spec: MontageSpec, credit: string | null): Promise<TextOverlay[]> {
  const overlays: TextOverlay[] = [];
  const hasBadge = spec.texts.some((t) => t.kind === "badge");
  const center = (w: number) => Math.round((VIDEO_W - w) / 2);
  for (const text of spec.texts) {
    const layer = await textFor(text);
    if (!layer) continue;
    let x = center(layer.width);
    let y: number;
    if (text.kind === "badge") {
      x = 36;
      y = SAFE_TOP;
    } else if (text.kind === "cta") {
      y = 1280 - 230 - layer.height;
    } else if (text.position === "top") {
      y = hasBadge ? SAFE_TOP + 70 : SAFE_TOP;
    } else if (text.position === "center") {
      y = Math.round((VIDEO_H - layer.height) / 2);
    } else {
      y = BOTTOM_BLOCK - layer.height;
    }
    overlays.push({ data: layer.data, x, y, startMs: text.startMs, endMs: text.endMs });
  }
  if (credit) {
    const layer = await shadowText(`Son : ${credit}`, { font: "semibold", size: 20, width: 640, opacity: 0.85 });
    const startMs = spec.endCard ? spec.endCard.startMs : Math.max(0, spec.durationMs - 3_000);
    overlays.push({
      data: layer.data,
      x: center(layer.width),
      y: 1280 - 192 - layer.height,
      startMs,
      endMs: spec.durationMs,
    });
  }
  return overlays;
}

/** Titre : texte blanc dans un cadre sombre arrondi, lisible même sur fond blanc. */
async function caption(text: string, size: number) {
  const label = await textLayer(text, { font: "extrabold", size, color: "#FFFFFF", width: 600 });
  const padX = Math.round(size * 0.55);
  const padY = Math.round(size * 0.3);
  const width = label.width + padX * 2;
  const height = label.height + padY * 2;
  const box = Buffer.from(
    `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${Math.round(size * 0.45)}" fill="black" fill-opacity="0.5"/></svg>`,
  );
  const data = await sharp(box)
    .composite([{ input: label.data, left: padX, top: padY }])
    .png()
    .toBuffer();
  return { data, width, height };
}

async function textFor(text: MontageText) {
  switch (text.kind) {
    case "title":
      return caption(text.text, text.size === "xl" ? 60 : 44);
    case "price":
      return pill(text.text, {
        font: "bold",
        size: text.size === "xl" ? 70 : 44,
        color: "#000000",
        background: BRAND_ORANGE,
      });
    case "badge": {
      const promo = /^-|PROMO/.test(text.text);
      return pill(text.text.toUpperCase(), {
        font: "extrabold",
        size: 30,
        color: promo ? "#FFFFFF" : "#000000",
        background: promo ? PROMO_RED : BRAND_GREEN,
      });
    }
    case "cta":
      return shadowText(text.text, { font: "semibold", size: 32, width: 640 });
    default:
      return null;
  }
}

export type TextRenderInput = {
  spec: MontageSpec;
  basePath: string;
  credit: string | null;
  workDir: string;
  outPath: string;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
  timeoutMs?: number;
};

/** Pose les textes (fondu court à l'entrée et à la sortie) sur la vidéo de base. */
export async function renderText(input: TextRenderInput) {
  const started = Date.now();
  const overlays = await textOverlays(input.spec, input.credit);
  if (!overlays.length) {
    await copyFile(input.basePath, input.outPath);
    return { totalMs: Date.now() - started };
  }
  const bin = (await resolveFfmpegBin()) || ffmpegBin();
  const seconds = input.spec.durationMs / 1000;
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"];
  args.push("-i", input.basePath);
  const lines: string[] = [];
  let current = "0:v";
  for (let i = 0; i < overlays.length; i += 1) {
    const overlay = overlays[i]!;
    const file = path.join(input.workDir, `text-${i}.png`);
    await writeFile(file, overlay.data);
    args.push("-loop", "1", "-framerate", String(VIDEO_FPS), "-t", seconds.toFixed(3), "-i", file);
    const a = overlay.startMs / 1000;
    const b = Math.min(seconds, overlay.endMs / 1000);
    const fade = Math.min(0.2, (b - a) / 3);
    const fadeIn = a > 0.05 ? `fade=t=in:st=${a.toFixed(3)}:d=${fade.toFixed(3)}:alpha=1,` : "";
    const fadeOut =
      b < seconds - 0.05 ? `fade=t=out:st=${(b - fade).toFixed(3)}:d=${fade.toFixed(3)}:alpha=1,` : "";
    lines.push(`[${i + 1}:v]format=rgba,${fadeIn}${fadeOut}setsar=1[t${i}]`);
    const out = `o${i}`;
    lines.push(
      `[${current}][t${i}]overlay=x=${overlay.x}:y=${overlay.y}:eof_action=pass:enable='between(t,${a.toFixed(3)},${b.toFixed(3)})'[${out}]`,
    );
    current = out;
  }
  lines.push(`[${current}]format=yuv420p[vout]`);
  const graphPath = path.join(input.workDir, "text.graph");
  await writeFile(graphPath, lines.join(";\n"));
  args.push(...(await graphArgs(bin, graphPath)), "-map", "[vout]", "-map", "0:a?", "-c:a", "copy");
  args.push(...VIDEO_CODEC, "-crf", "26", "-t", seconds.toFixed(3), "-movflags", "+faststart", input.outPath);
  await runWithProgress(bin, args, {
    durationMs: input.spec.durationMs,
    signal: input.signal,
    onProgress: input.onProgress,
    timeoutMs: input.timeoutMs ?? RENDER_TIMEOUT_MS,
  });
  return { totalMs: Date.now() - started };
}
