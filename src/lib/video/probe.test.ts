// node --import tsx src/lib/video/probe.test.ts
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { runFfmpeg } from "@/lib/ffmpeg.server";
import { checkVideoBuffer, probeVideo, sniffVideoContainer } from "./probe.server";

const gen = (args: string[]) =>
  runFfmpeg(["-y", "-hide_banner", "-loglevel", "error", ...args], 60_000);

async function main() {
const dir = await mkdtemp(path.join(tmpdir(), "shipshop-probe-test-"));
const out = (name: string) => path.join(dir, name);
try {
  // Vidéo MP4 normale avec son.
  await gen([
    "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out("ok.mp4"),
  ]);
  const ok = await readFile(out("ok.mp4"));
  assert.equal(sniffVideoContainer(ok), "mp4");
  const good = await checkVideoBuffer(ok);
  assert.ok(good.ok && good.probe, "mp4 accepté");
  if (good.ok && good.probe) {
    assert.equal(good.probe.codec, "h264");
    assert.equal(good.probe.width, 320);
    assert.equal(good.probe.height, 240);
    assert.ok(good.probe.hasAudio);
    assert.ok(Math.abs(good.probe.durationMs - 2000) < 150, `durée ${good.probe.durationMs}`);
    assert.equal(good.probe.fps, 25);
  }

  // Vidéo tournée (téléphone tenu droit) : dimensions affichées inversées.
  await gen(["-display_rotation", "90", "-i", out("ok.mp4"), "-c", "copy", out("rot.mp4")]);
  const rot = await probeVideo(out("rot.mp4"));
  assert.ok(rot && rot !== "unavailable", "rotation lue");
  if (rot && rot !== "unavailable") {
    assert.ok(rot.rotation === 90 || rot.rotation === 270, `rotation ${rot.rotation}`);
    assert.equal(rot.width, 240);
    assert.equal(rot.height, 320);
  }

  // WebM sans son.
  await gen([
    "-f", "lavfi", "-i", "testsrc=size=160x120:rate=15:duration=1",
    "-c:v", "libvpx", "-b:v", "200k", out("ok.webm"),
  ]);
  const webm = await checkVideoBuffer(await readFile(out("ok.webm")));
  assert.ok(webm.ok && webm.probe && !webm.probe.hasAudio && webm.probe.codec === "vp8", "webm accepté, sans son");

  // Faux fichier renommé en .mp4.
  const fake = await checkVideoBuffer(Buffer.from("ceci n'est pas une vidéo, juste du texte".repeat(20)));
  assert.ok(!fake.ok && /pas une vidéo/.test(fake.error), "texte refusé");
  // Image JPEG présentée comme vidéo.
  assert.equal(sniffVideoContainer(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])), null);

  // En-tête MP4 valide suivi de déchets : illisible.
  const junk = Buffer.concat([ok.subarray(0, 32), Buffer.alloc(4096, 7)]);
  const bad = await checkVideoBuffer(junk);
  assert.ok(!bad.ok && /illisible/.test(bad.error), "mp4 abîmé refusé");

  // Envoi coupé au milieu (index MP4 en fin de fichier, jamais reçu).
  await gen([
    "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=3",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", out("slow.mp4"),
  ]);
  const slow = await readFile(out("slow.mp4"));
  const cut = await checkVideoBuffer(slow.subarray(0, Math.floor(slow.length * 0.6)));
  assert.ok(!cut.ok, "fichier incomplet refusé");

  // Durée maximale.
  const long = await checkVideoBuffer(ok, { maxDurationMs: 1000 });
  assert.ok(!long.ok && /trop longue/.test(long.error), "trop longue refusée");

  await writeFile(out("done"), "1");
  console.log("probe.test : OK");
} finally {
  await rm(dir, { recursive: true, force: true });
}
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
