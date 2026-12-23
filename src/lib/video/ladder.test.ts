/**
 * Paliers de qualité : tailles paires, jamais d'agrandissement, orientation,
 * cadence plafonnée, débits.
 *
 *   node --import tsx src/lib/video/ladder.test.ts
 */
import assert from "node:assert/strict";
import { videoPipelineMode } from "./flag";
import {
  needsFpsFilter,
  outputFps,
  planRenditions,
  posterSeekSeconds,
} from "./ladder";
import {
  LONG_VIDEO_MAX_MS,
  MODERATION_MAX_FRAMES,
  hlsGop,
  moderationFrameCount,
  moderationIntervalSeconds,
} from "./limits";

function main() {
  // Portrait 1080×1920 : 480p + 720p, en portrait.
  const portrait = planRenditions({ width: 1080, height: 1920, fps: 30, hasAudio: true }, "SHORT");
  assert.deepEqual(
    portrait.map((r) => [r.label, r.width, r.height]),
    [["480p", 480, 854], ["720p", 720, 1280]],
  );
  assert.equal(portrait[0].profile, "main");
  assert.equal(portrait[1].profile, "high");
  assert.equal(portrait[0].videoKbps, 1000);
  assert.equal(portrait[0].maxrateKbps, 1000);
  assert.equal(portrait[0].bufsizeKbps, 2000);
  assert.equal(portrait[0].audioKbps, 96);
  assert.equal(portrait[1].audioKbps, 128);

  // Paysage 1920×1080 : même chose, couché.
  const landscape = planRenditions({ width: 1920, height: 1080, fps: 30, hasAudio: true }, "SHORT");
  assert.deepEqual(
    landscape.map((r) => [r.width, r.height]),
    [[854, 480], [1280, 720]],
  );

  // Source 720p exacte : 720p gardé (pas d'agrandissement, pas de perte).
  assert.deepEqual(
    planRenditions({ width: 720, height: 1280, fps: 30, hasAudio: true }, "SHORT").map((r) => r.label),
    ["480p", "720p"],
  );

  // Source 540×960 : 480p seulement (jamais de 720p agrandi).
  assert.deepEqual(
    planRenditions({ width: 540, height: 960, fps: 30, hasAudio: true }, "SHORT").map((r) => r.label),
    ["480p"],
  );

  // Petite source 360×640 : une version à sa taille, débit réduit.
  const small = planRenditions({ width: 360, height: 640, fps: 30, hasAudio: true }, "SHORT");
  assert.equal(small.length, 1);
  assert.deepEqual([small[0].label, small[0].width, small[0].height], ["360p", 360, 640]);
  assert.ok(small[0].videoKbps < 1000 && small[0].videoKbps >= 250);

  // Dimensions impaires → paires.
  for (const r of planRenditions({ width: 721, height: 1283, fps: 30, hasAudio: true }, "SHORT")) {
    assert.equal(r.width % 2, 0);
    assert.equal(r.height % 2, 0);
  }
  const tiny = planRenditions({ width: 175, height: 311, fps: 30, hasAudio: false }, "SHORT")[0];
  assert.equal(tiny.width % 2, 0);
  assert.equal(tiny.height % 2, 0);

  // Vidéo longue 1080p : 360p, 480p, 720p.
  assert.deepEqual(
    planRenditions({ width: 1920, height: 1080, fps: 25, hasAudio: true }, "LONG").map((r) => r.label),
    ["360p", "480p", "720p"],
  );

  // Sans son : pas de débit audio.
  assert.ok(
    planRenditions({ width: 1080, height: 1920, fps: 30, hasAudio: false }, "SHORT").every(
      (r) => r.audioKbps === null,
    ),
  );

  // Dimensions absurdes : rien.
  assert.deepEqual(planRenditions({ width: 0, height: 1920, fps: 30, hasAudio: true }, "SHORT"), []);
  assert.deepEqual(planRenditions({ width: Number.NaN, height: 10, fps: 30, hasAudio: true }, "SHORT"), []);

  // Cadence : plafond 30, inconnue → 30, 24 et 29,97 gardées.
  assert.equal(outputFps(60), 30);
  assert.equal(outputFps(null), 30);
  assert.equal(outputFps(24), 24);
  assert.equal(outputFps(29.97), 29.97);
  assert.equal(planRenditions({ width: 1080, height: 1920, fps: 60, hasAudio: true }, "SHORT")[0].fps, 30);
  assert.equal(needsFpsFilter(60), true);
  assert.equal(needsFpsFilter(null), true);
  assert.equal(needsFpsFilter(30), false);
  assert.equal(needsFpsFilter(29.97), false);

  // Miniature : 1 s, ou le tiers d'une vidéo très courte.
  assert.equal(posterSeekSeconds(8000), 1);
  assert.equal(posterSeekSeconds(1500), 0.5);
  assert.equal(posterSeekSeconds(0), 0);
  assert.equal(posterSeekSeconds(null), 0);

  // Modération : une image toutes les 10 s, 30 au plus (étalées au-delà de 5 min).
  assert.equal(moderationIntervalSeconds(25_000), 10);
  assert.equal(moderationFrameCount(25_000), 3);
  assert.equal(moderationFrameCount(4_000), 1);
  assert.equal(moderationFrameCount(300_000), 30);
  assert.equal(moderationIntervalSeconds(600_000), 20);
  assert.equal(moderationFrameCount(600_000), 30);
  assert.ok(moderationFrameCount(LONG_VIDEO_MAX_MS) <= MODERATION_MAX_FRAMES);
  // HLS : image clé toutes les 2 s.
  assert.equal(hlsGop(30), 60);
  assert.equal(hlsGop(25), 50);
  assert.equal(hlsGop(29.97), 60);

  // Interrupteur : off par défaut, valeurs inconnues → off.
  const saved = process.env.VIDEO_PIPELINE;
  delete process.env.VIDEO_PIPELINE;
  assert.equal(videoPipelineMode(), "off");
  process.env.VIDEO_PIPELINE = " Shadow ";
  assert.equal(videoPipelineMode(), "shadow");
  process.env.VIDEO_PIPELINE = "on";
  assert.equal(videoPipelineMode(), "on");
  process.env.VIDEO_PIPELINE = "oui";
  assert.equal(videoPipelineMode(), "off");
  if (saved === undefined) delete process.env.VIDEO_PIPELINE;
  else process.env.VIDEO_PIPELINE = saved;

  console.log("ladder.test : OK");
}

main();
