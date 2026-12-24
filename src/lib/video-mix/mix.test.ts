import { strict as assert } from "node:assert";

import { allVideosMixed } from "./client";
import {
  canCopyVideo,
  isMixedVideoUrl,
  isVideoOnlyMedia,
  mixFfmpegArgs,
  mixFilter,
  mixFingerprint,
  mixTiming,
  normalizeMixSettings,
  withoutVideoPosters,
} from "./plan";

// ---------- Réglages ----------

assert.deepEqual(normalizeMixSettings(null), {
  musicStartMs: 0,
  musicVolume: 100,
  originalVolume: 100,
  fadeIn: true,
  fadeOut: true,
});
const wild = normalizeMixSettings({ musicStartMs: -5, musicVolume: 999, originalVolume: "abc", fadeIn: "yes" });
assert.equal(wild.musicStartMs, 0);
assert.equal(wild.musicVolume, 200);
assert.equal(wild.originalVolume, 100);
assert.equal(wild.fadeIn, false, "seul true active le fondu");

// ---------- Passage joué ----------

const base = normalizeMixSettings({ musicStartMs: 5_000 });
assert.deepEqual(mixTiming(10_000, 40_000, base), {
  durationMs: 10_000,
  startMs: 5_000,
  musicMs: 10_000,
  fadeInMs: 500,
  fadeOutMs: 1_500,
});
// Passage plus court que la vidéo : musique jouée jusqu'au bout, puis silence.
const late = mixTiming(8_000, 40_000, normalizeMixSettings({ musicStartMs: 35_000 }));
assert.equal(late.startMs, 35_000);
assert.equal(late.musicMs, 5_000);
assert.equal(late.fadeOutMs, 1_250);
// Début au-delà du morceau : ramené 1 s avant la fin.
assert.equal(mixTiming(8_000, 40_000, normalizeMixSettings({ musicStartMs: 600_000 })).startMs, 39_000);
// Vidéo très courte : fondus proportionnés.
const short = mixTiming(1_000, 40_000, base);
assert.equal(short.fadeInMs, 250);
assert.equal(short.fadeOutMs, 250);
assert.equal(mixTiming(10_000, 40_000, normalizeMixSettings({ fadeIn: false, fadeOut: false })).fadeOutMs, 0);
assert.throws(() => mixTiming(0, 40_000, base));
assert.throws(() => mixTiming(10_000, 100, base));

// ---------- Filtre audio ----------

const both = mixFilter({ videoHasAudio: true, timing: mixTiming(10_000, 40_000, base), settings: normalizeMixSettings({ musicVolume: 60 }) });
assert.match(both, /\[1:a\]aformat=sample_rates=48000:channel_layouts=stereo,volume=0\.600,afade=t=in:st=0:d=0\.500,afade=t=out:st=8\.500:d=1\.500,apad=whole_dur=10\.000\[mus\]/);
assert.match(both, /\[0:a:0\][^;]*volume=1\.000[^;]*\[orig\]/);
assert.match(both, /\[orig\]\[mus\]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0\.95:level=false:latency=true,atrim=0:10\.000\[aout\]$/);

const muted = mixFilter({ videoHasAudio: true, timing: mixTiming(10_000, 40_000, base), settings: normalizeMixSettings({ originalVolume: 0 }) });
assert.ok(!muted.includes("[0:a"), "son d'origine coupé : pas lu");
assert.ok(!muted.includes("amix"));
const silent = mixFilter({ videoHasAudio: false, timing: mixTiming(10_000, 40_000, base), settings: base });
assert.ok(!silent.includes("[0:a"), "vidéo sans son : musique seule");

// ---------- Commande ----------

const args = mixFfmpegArgs({
  videoPath: "C:/tmp/in video.mp4",
  musicPath: "C:/tmp/m.m4a",
  outputPath: "C:/tmp/out.mp4",
  videoHasAudio: true,
  timing: mixTiming(10_000, 40_000, base),
  settings: base,
  copyVideo: true,
});
assert.deepEqual(args.slice(0, 9), ["-y", "-i", "C:/tmp/in video.mp4", "-ss", "5.000", "-t", "10.000", "-i", "C:/tmp/m.m4a"]);
assert.ok(args.includes("0:V:0"));
assert.deepEqual(args.slice(args.indexOf("-c:v"), args.indexOf("-c:v") + 2), ["-c:v", "copy"]);
assert.equal(args[args.indexOf("-b:a") + 1], "128k");
assert.equal(args[args.indexOf("-ar") + 1], "48000");
assert.equal(args.at(-1), "C:/tmp/out.mp4");
assert.equal(args.filter((a) => a === "-t").length, 2, "durée du passage et de la sortie");
const reencode = mixFfmpegArgs({
  videoPath: "a",
  musicPath: "b",
  outputPath: "c",
  videoHasAudio: false,
  timing: mixTiming(10_000, 40_000, base),
  settings: base,
  copyVideo: false,
});
assert.equal(reencode[reencode.indexOf("-c:v") + 1], "libx264");
assert.equal(canCopyVideo("h264"), true);
assert.equal(canCopyVideo("mpeg4"), false);

// ---------- Empreinte et URL ----------

const fp = (settings = base) =>
  mixFingerprint({ originalUrl: "/uploads/a.mp4", soundtrackId: "s1", audioUrl: "/uploads/sounds/x.m4a", settings });
assert.equal(fp(), fp());
assert.notEqual(fp(), fp(normalizeMixSettings({ musicStartMs: 5_000, musicVolume: 90 })));
assert.equal(isMixedVideoUrl("/uploads/videos/mix/abc123.mp4"), true);
assert.equal(isMixedVideoUrl("https://shipshop.example/uploads/videos/mix/abc123.mp4?v=2"), true);
assert.equal(isMixedVideoUrl("/uploads/abc123.mp4"), false);
assert.equal(isMixedVideoUrl("/uploads/videos/montage/abc.mp4"), false);
assert.equal(isMixedVideoUrl(null), false);

// ---------- Vignettes des vidéos (envoi de l'app : [x.jpg, x.mp4]) ----------

assert.deepEqual(withoutVideoPosters(["/uploads/a.jpg", "/uploads/a.mp4"]), ["/uploads/a.mp4"]);
assert.equal(isVideoOnlyMedia(["/uploads/a.jpg", "/uploads/a.mp4"]), true, "vignette ≠ photo");
assert.equal(isVideoOnlyMedia(["/uploads/b.jpg", "/uploads/a.jpg", "/uploads/a.mp4"]), false, "vraie photo en plus");
assert.equal(isVideoOnlyMedia(["/uploads/b.jpg"]), false);
assert.equal(isVideoOnlyMedia([]), false);
assert.equal(allVideosMixed(["/uploads/videos/mix/m1.jpg", "/uploads/videos/mix/m1.mp4"]), true);
assert.equal(allVideosMixed(["/uploads/a.jpg", "/uploads/a.mp4"]), false);
assert.equal(allVideosMixed(["/uploads/b.jpg", "/uploads/videos/mix/m1.mp4"]), false, "photo + vidéo mixée");
assert.equal(allVideosMixed([]), false);

console.log("mix.test: ok");
