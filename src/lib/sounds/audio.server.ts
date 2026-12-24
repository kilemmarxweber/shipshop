/**
 * Préparation d'un son pour la bibliothèque : analyse (tempo, refrain,
 * qualité), puis fichier court prêt à jouer : 60 s max à partir du refrain,
 * volume harmonisé, fondus, AAC 80 kbit/s (~600 Ko).
 */
import { spawn } from "child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";

import { ffmpegBin, probeDurationMs, resolveFfmpegBin, runFfmpeg } from "@/lib/ffmpeg.server";
import {
  estimateBpm,
  findHookMs,
  qualityProblem,
  secondLevels,
  type Pcm,
} from "@/lib/sounds/analysis";
import { safeFetch } from "@/lib/sounds/safe-fetch.server";

export const LIBRARY_CLIP_SECONDS = 60;
const ANALYSIS_RATE = 11025;
/** Source lue au plus : 10 min (au-delà, ce n'est pas un morceau). */
export const SOURCE_MAX_SECONDS = 600;
export const SOURCE_MAX_BYTES = 40 * 1024 * 1024;

/** Décode en PCM mono flottant, sans fichier intermédiaire. */
export async function decodePcm(inputPath: string, rate = ANALYSIS_RATE): Promise<Pcm> {
  const bin = (await resolveFfmpegBin()) || ffmpegBin();
  return new Promise((resolve, reject) => {
    const child = spawn(
      /*turbopackIgnore: true*/ bin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-t",
        String(SOURCE_MAX_SECONDS),
        "-i",
        inputPath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(rate),
        "-f",
        "f32le",
        "pipe:1",
      ],
      { windowsHide: true, env: process.env },
    );
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Décodage audio trop long"));
    }, 120_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || `ffmpeg exited ${code}`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const usable = buffer.length - (buffer.length % 4);
      const samples = new Float32Array(usable / 4);
      for (let i = 0; i < samples.length; i += 1) samples[i] = buffer.readFloatLE(i * 4);
      resolve({ samples, sampleRate: rate });
    });
  });
}

export type PreparedSound = {
  buffer: Buffer;
  durationMs: number;
  bpm: number | null;
  /** Début du refrain dans la source (ms). Le fichier préparé commence là. */
  sourceHookMs: number;
  sourceDurationMs: number;
};

/**
 * Analyse puis coupe. Lève une erreur lisible si le son est refusé
 * (trop court, silencieux, saturé).
 */
export async function prepareLibrarySound(
  input: Buffer,
  opts?: { clipSeconds?: number; minSeconds?: number; startMs?: number },
): Promise<PreparedSound> {
  if (input.length < 1024) throw new Error("Fichier audio vide");
  if (input.length > SOURCE_MAX_BYTES) throw new Error("Fichier audio trop lourd");
  const clipSeconds = opts?.clipSeconds ?? LIBRARY_CLIP_SECONDS;
  const dir = await mkdtemp(path.join(tmpdir(), "shipshop-snd-"));
  const inputPath = path.join(dir, "in.bin");
  const outputPath = path.join(dir, "out.m4a");
  try {
    await writeFile(inputPath, input);
    const pcm = await decodePcm(inputPath);
    const problem = qualityProblem(pcm, opts?.minSeconds ?? 40);
    if (problem) throw new Error(`Son refusé : ${problem}`);
    const bpm = estimateBpm(pcm);
    const levels = secondLevels(pcm);
    const sourceDurationMs = Math.round((pcm.samples.length / pcm.sampleRate) * 1000);
    const hookMs = opts?.startMs ?? findHookMs(levels, clipSeconds, bpm);
    const lengthSec = Math.min(clipSeconds, (sourceDurationMs - hookMs) / 1000);
    const fadeOut = Math.min(2.5, lengthSec / 6);

    await runFfmpeg(
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        (hookMs / 1000).toFixed(3),
        "-t",
        lengthSec.toFixed(3),
        "-i",
        inputPath,
        "-vn",
        "-af",
        [
          "loudnorm=I=-14:TP=-1.5:LRA=11",
          "afade=t=in:st=0:d=0.4",
          `afade=t=out:st=${(lengthSec - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`,
        ].join(","),
        "-ar",
        "44100",
        "-ac",
        "2",
        "-c:a",
        "aac",
        "-b:a",
        "80k",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      120_000,
    );
    const size = (await stat(outputPath)).size;
    if (size < 2048) throw new Error("Son illisible après préparation");
    const durationMs = (await probeDurationMs(outputPath)) ?? Math.round(lengthSec * 1000);
    return {
      buffer: await readFile(outputPath),
      durationMs: Math.min(durationMs, clipSeconds * 1000),
      bpm,
      sourceHookMs: hookMs,
      sourceDurationMs,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Morceau entier (10 min au plus) pour l'éditeur vidéo : la personne choisit
 * elle-même le passage. Volume harmonisé, AAC 96 kbit/s ; `hookMs` indique
 * le refrain (passage proposé par défaut).
 */
export async function prepareFullTrack(input: Buffer): Promise<PreparedSound> {
  if (input.length < 1024) throw new Error("Fichier audio vide");
  if (input.length > SOURCE_MAX_BYTES) throw new Error("Fichier audio trop lourd");
  const dir = await mkdtemp(path.join(tmpdir(), "shipshop-snd-"));
  const inputPath = path.join(dir, "in.bin");
  const outputPath = path.join(dir, "out.m4a");
  try {
    await writeFile(inputPath, input);
    const pcm = await decodePcm(inputPath);
    const problem = qualityProblem(pcm, 8);
    if (problem) throw new Error(`Son refusé : ${problem}`);
    const bpm = estimateBpm(pcm);
    const sourceDurationMs = Math.round((pcm.samples.length / pcm.sampleRate) * 1000);
    const hookMs = sourceDurationMs > 45_000 ? findHookMs(secondLevels(pcm), 30, bpm) : 0;
    await runFfmpeg(
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-t",
        String(SOURCE_MAX_SECONDS),
        "-i",
        inputPath,
        "-vn",
        "-af",
        "loudnorm=I=-14:TP=-1.5:LRA=11",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-movflags",
        "+faststart",
        outputPath,
      ],
      300_000,
    );
    const size = (await stat(outputPath)).size;
    if (size < 2048) throw new Error("Son illisible après préparation");
    const durationMs = (await probeDurationMs(outputPath)) ?? sourceDurationMs;
    return { buffer: await readFile(outputPath), durationMs, bpm, sourceHookMs: hookMs, sourceDurationMs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Téléchargement d'une source, taille plafonnée, délai limité : https,
 * hébergeurs reconnus et aucune adresse interne (safe-fetch.server).
 */
export async function downloadSource(url: string) {
  const res = await safeFetch(url, { maxBytes: SOURCE_MAX_BYTES, timeoutMs: 90_000 });
  if (res.status === 404 || res.status === 410) {
    throw new Error("Son introuvable chez l'hébergeur (adresse expirée)");
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Téléchargement impossible (${res.status})`);
  }
  if (/^(text\/html|application\/json)/i.test(res.contentType)) {
    throw new Error("L'hébergeur n'a pas rendu de fichier audio");
  }
  return res.buffer;
}
