/**
 * Analyse d'un son décodé (PCM mono) : tempo, passage le plus présent
 * (refrain) et niveaux. Fonctions pures, testées sans ffmpeg.
 */

export type Pcm = { samples: Float32Array; sampleRate: number };

const HOP = 256;
const FRAME = 512;

/** Énergie par trame de ~23 ms (à 11 025 Hz), pour le tempo. */
function frameEnergies(pcm: Pcm) {
  const { samples } = pcm;
  const count = Math.max(0, Math.floor((samples.length - FRAME) / HOP) + 1);
  const out = new Float32Array(count);
  for (let f = 0; f < count; f += 1) {
    let sum = 0;
    const start = f * HOP;
    for (let i = 0; i < FRAME; i += 1) {
      const v = samples[start + i]!;
      sum += v * v;
    }
    out[f] = Math.log1p(1000 * (sum / FRAME));
  }
  return out;
}

/**
 * Tempo en battements par minute (70 à 170), ou null si le son n'a pas de
 * pulsation nette. Attaques (hausses d'énergie), puis autocorrélation.
 */
export function estimateBpm(pcm: Pcm, min = 70, max = 170): number | null {
  const energies = frameEnergies(pcm);
  if (energies.length < 64) return null;
  const onset = new Float32Array(energies.length);
  for (let i = 1; i < energies.length; i += 1) {
    onset[i] = Math.max(0, energies[i]! - energies[i - 1]!);
  }
  let mean = 0;
  for (const v of onset) mean += v;
  mean /= onset.length;
  for (let i = 0; i < onset.length; i += 1) onset[i] = onset[i]! - mean;

  const framesPerSec = pcm.sampleRate / HOP;
  const lagFor = (bpm: number) => (60 / bpm) * framesPerSec;
  const minLag = Math.floor(lagFor(max));
  const maxLag = Math.ceil(lagFor(min));
  if (maxLag >= onset.length / 2) return null;

  const corr = (lag: number) => {
    if (lag <= 0 || lag >= onset.length) return 0;
    let sum = 0;
    for (let i = lag; i < onset.length; i += 1) sum += onset[i]! * onset[i - lag]!;
    return sum / (onset.length - lag);
  };

  let zero = 0;
  for (const v of onset) zero += v * v;
  zero /= onset.length;
  if (zero <= 0) return null;

  let bestLag = 0;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    // Le double du tempo renforce la bonne période (moins d'erreurs d'octave).
    const bpm = (60 * framesPerSec) / lag;
    const prefer = bpm >= 88 && bpm <= 135 ? 1.08 : 1;
    const score = (corr(lag) + 0.5 * corr(lag * 2)) * prefer;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (!bestLag || bestScore / zero < 0.05) return null;

  // Affinage sub-trame : parabole autour du pic.
  const left = corr(bestLag - 1);
  const mid = corr(bestLag);
  const right = corr(bestLag + 1);
  const denom = left - 2 * mid + right;
  const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (left - right) / (2 * denom))) : 0;
  return Math.round((60 * framesPerSec) / (bestLag + shift));
}

/** Niveau RMS (dBFS) de chaque seconde. */
export function secondLevels(pcm: Pcm) {
  const per = pcm.sampleRate;
  const seconds = Math.floor(pcm.samples.length / per);
  const out: number[] = [];
  for (let s = 0; s < seconds; s += 1) {
    let sum = 0;
    for (let i = s * per; i < (s + 1) * per; i += 1) {
      const v = pcm.samples[i]!;
      sum += v * v;
    }
    out.push(10 * Math.log10(sum / per + 1e-12));
  }
  return out;
}

/**
 * Début (ms) du passage de `windowSec` le plus présent, en sautant l'intro.
 * Calé sur une mesure (4 temps) si le tempo est connu.
 */
export function findHookMs(
  levels: readonly number[],
  windowSec: number,
  bpm?: number | null,
) {
  const duration = levels.length;
  const window = Math.min(windowSec, duration);
  if (duration - window < 3) return 0;
  const skip = Math.min(Math.max(6, Math.round(duration * 0.08)), duration - window);
  // Puissance linéaire : un passage fort compte plus qu'en dB.
  const power = levels.map((db) => Math.pow(10, db / 10));
  let best = skip;
  let bestMean = -Infinity;
  for (let start = skip; start <= duration - window; start += 1) {
    let sum = 0;
    for (let i = start; i < start + window; i += 1) sum += power[i]!;
    // Légère préférence pour un début plus tôt (le refrain arrive vite).
    const mean = (sum / window) * (1 - 0.002 * (start - skip));
    if (mean > bestMean) {
      bestMean = mean;
      best = start;
    }
  }
  let startMs = best * 1000;
  if (bpm && bpm > 0) {
    const barMs = (4 * 60_000) / bpm;
    startMs = Math.round(Math.round(startMs / barMs) * barMs);
  }
  return Math.max(0, Math.min(startMs, (duration - window) * 1000));
}

/**
 * Crête, RMS (dBFS) et part d'échantillons écrêtés. Un master fort touche
 * souvent le plafond sans distordre : seuls les plateaux (au moins 3
 * échantillons de suite collés au plafond) comptent comme saturation.
 */
export function levelsOf(pcm: Pcm) {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  let run = 0;
  for (const v of pcm.samples) {
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) {
      run += 1;
      if (run === 3) clipped += 3;
      else if (run > 3) clipped += 1;
    } else {
      run = 0;
    }
    sum += v * v;
  }
  const n = Math.max(1, pcm.samples.length);
  return {
    peakDb: 20 * Math.log10(peak + 1e-12),
    rmsDb: 10 * Math.log10(sum / n + 1e-12),
    clipRatio: clipped / n,
  };
}

/** Raison de refuser un son (silence, saturation, trop court), ou null. */
export function qualityProblem(pcm: Pcm, minSeconds = 40) {
  const seconds = pcm.samples.length / pcm.sampleRate;
  if (seconds < minSeconds) return `trop court (${Math.round(seconds)} s)`;
  const level = levelsOf(pcm);
  if (level.rmsDb < -38) return "presque silencieux";
  if (level.clipRatio > 0.01) return "saturé";
  return null;
}
