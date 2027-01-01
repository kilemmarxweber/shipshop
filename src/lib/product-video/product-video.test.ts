import { strict as assert } from "node:assert";
import {
  buildMontage,
  cutAt,
  legacyMotions,
  shotTransform,
  transitionMs,
  type MontageSpec,
} from "./build";
import { buildBaseGraph, planSegments, toFrames, zoompanExpr } from "./render-plan";
import { defaultDurationMs, defaultTemplateId, MONTAGE_TEMPLATES, templateById, type ShotMotion } from "./templates";

/** Plans contigus, sans trou, chacun assez long pour être vu. */
function checkTimeline(spec: MontageSpec) {
  const start = spec.grid ? spec.grid.endMs : 0;
  const end = spec.endCard ? spec.endCard.startMs : spec.durationMs;
  assert.equal(spec.cuts[0]!.startMs, start, "début");
  assert.equal(spec.cuts[spec.cuts.length - 1]!.endMs, end, "fin");
  for (let i = 0; i < spec.cuts.length; i += 1) {
    const cut = spec.cuts[i]!;
    assert.ok(cut.endMs - cut.startMs >= 440, `plan ${i} trop court (${cut.endMs - cut.startMs} ms)`);
    if (i > 0) assert.equal(cut.startMs, spec.cuts[i - 1]!.endMs, `trou avant le plan ${i}`);
    assert.ok(cut.image >= 0 && cut.image < spec.imageCount);
  }
}

/** Coupes sur les temps (à 1 ms près), sauf la fin absorbée. */
function onBeats(spec: MontageSpec) {
  return spec.cuts.slice(1).every((cut) => {
    const beats = cut.startMs / spec.beatMs;
    return Math.abs(beats - Math.round(beats)) * spec.beatMs <= 1;
  });
}

// Une seule photo : plusieurs plans sur la même image, en rythme.
{
  const spec = buildMontage({ templateId: "details", imageCount: 1, bpm: 120 });
  assert.equal(spec.durationMs, 15_000);
  assert.deepEqual(spec.endCard, { startMs: 12_500, endMs: 15_000 });
  checkTimeline(spec);
  assert.ok(onBeats(spec));
  assert.ok(spec.cuts.every((cut) => cut.image === 0));
  assert.ok(new Set(spec.cuts.map((cut) => `${cut.focus.x},${cut.focus.y},${cut.focus.zoom}`)).size >= 4);
}

// Plusieurs photos : chaque photo au moins une fois, pour tous les modèles.
for (const tpl of MONTAGE_TEMPLATES) {
  for (const count of [1, 2, 5, 12]) {
    for (const bpm of [72, 104, 128, 170]) {
      const spec = buildMontage({ templateId: tpl.id, imageCount: count, bpm });
      checkTimeline(spec);
      const seen = new Set(spec.cuts.map((cut) => cut.image));
      if (spec.grid) for (const i of spec.grid.images) seen.add(i);
      assert.equal(seen.size, count, `${tpl.id} ${count} photos ${bpm} BPM`);
    }
  }
}

// Catalogue : mosaïque d'ouverture puis les photos.
{
  const spec = buildMontage({ templateId: "catalogue", imageCount: 4, bpm: 100 });
  assert.ok(spec.grid && spec.grid.endMs >= 1_800);
  assert.deepEqual(spec.grid!.images, [0, 1, 2, 3]);
  assert.equal(spec.cuts[0]!.startMs, spec.grid!.endMs);
}

// Textes : titre, badge promo, prix, image de fin.
{
  const spec = buildMontage({
    templateId: "flash-promo",
    imageCount: 3,
    bpm: 128,
    durationMs: 30_000,
    title: "Robe wax  verte  taille M",
    priceLabel: "25 000 FC",
    promoPercent: 20,
    shopName: "Kin Mode",
  });
  const kinds = spec.texts.map((text) => text.kind);
  assert.deepEqual(kinds, ["title", "badge", "price", "cta"]);
  assert.equal(spec.texts[0]!.text, "Robe wax verte taille M");
  assert.equal(spec.texts[1]!.text, "-20 %");
  assert.equal(spec.texts[2]!.size, "xl");
  assert.equal(spec.texts[3]!.text, "Kin Mode · sur Kuetu Shop");
  assert.equal(spec.texts[3]!.endMs, 30_000);
}
// Sans titre ni prix (vidéo de base, au « Suivant ») : aucun texte à saisir.
{
  const spec = buildMontage({ templateId: "vitrine", imageCount: 2 });
  assert.deepEqual(spec.texts.map((text) => text.kind), ["cta"]);
}

// Son plus court que la vidéo : la vidéo s'arrête avec le son.
assert.equal(buildMontage({ templateId: "story", imageCount: 3, durationMs: 60_000, trackMs: 41_000 }).durationMs, 41_000);
// Durée hors limites ramenée entre 6 et 60 s.
assert.equal(buildMontage({ templateId: "story", imageCount: 3, durationMs: 200_000 }).durationMs, 60_000);
assert.equal(buildMontage({ templateId: "story", imageCount: 3, durationMs: 1_000 }).durationMs, 6_000);
// Modèle inconnu : Vitrine.
assert.equal(buildMontage({ templateId: "nope", imageCount: 2 }).templateId, "vitrine");

// Cadrage : le centre reste dans l'image, le zoom avance.
for (const tpl of MONTAGE_TEMPLATES) {
  for (const motion of tpl.motions) {
    for (const t of [0, 0.3, 1]) {
      const view = shotTransform(motion, { x: 0.2, y: 0.9, zoom: 1.6 }, t);
      const half = 0.5 / view.zoom;
      assert.ok(view.cx >= half - 1e-9 && view.cx <= 1 - half + 1e-9);
      assert.ok(view.cy >= half - 1e-9 && view.cy <= 1 - half + 1e-9);
      assert.ok(view.zoom >= 1);
    }
  }
}
assert.ok(shotTransform("zoom-in", { x: 0.5, y: 0.5, zoom: 1 }, 1).zoom > shotTransform("zoom-in", { x: 0.5, y: 0.5, zoom: 1 }, 0).zoom);
assert.ok(shotTransform("punch", { x: 0.5, y: 0.5, zoom: 1 }, 0).zoom > 1.04);
// La photo garde sa taille : ni glissement de côté, ni gros plan (sauf « Détails »).
for (const tpl of MONTAGE_TEMPLATES) {
  for (const count of [1, 3]) {
    for (const cut of buildMontage({ templateId: tpl.id, imageCount: count }).cuts) {
      if (count === 1) assert.ok(!cut.transition.startsWith("slide"), `${tpl.id} glisse sur une seule photo`);
      if (tpl.id === "details") continue;
      for (const t of [0, 0.5, 1]) {
        const view = shotTransform(cut.motion, cut.focus, t);
        assert.equal(view.cx, 0.5);
        assert.ok(view.zoom <= 1.0501, `${tpl.id} zoom ${view.zoom}`);
      }
    }
  }
}
assert.equal(transitionMs("cut", 500), 0);
assert.ok(transitionMs("fade", 500) <= 250);

// Recherche du plan affiché, et ancien format.
{
  const spec = buildMontage({ templateId: "defile", imageCount: 3, bpm: 120 });
  assert.equal(cutAt(spec, 0)!.index, 0);
  assert.equal(cutAt(spec, spec.durationMs - 1), null);
  assert.deepEqual(legacyMotions(spec), ["+zoom-in", "+zoom-out", "+zoom-in"]);
}

// Choix d'office.
assert.equal(defaultTemplateId({ category: "Mode", imageCount: 3 }), "defile");
assert.equal(defaultTemplateId({ category: "Beauté", imageCount: 1 }), "details");
assert.equal(defaultTemplateId({ category: "Aliment", imageCount: 1 }), "marche");
assert.equal(defaultTemplateId({ category: "Tech", imageCount: 2, promoPercent: 15 }), "flash-promo");
assert.equal(defaultTemplateId({ category: null, imageCount: 5 }), "catalogue");
assert.equal(defaultDurationMs(1), 15_000);
assert.equal(defaultDurationMs(4), 30_000);
assert.equal(templateById("story").titleAt, "center");

// Rendu MP4 : segments à l'image près, sans trou ni décalage.
for (const tpl of MONTAGE_TEMPLATES) {
  for (const count of [1, 3, 6]) {
    for (const bpm of [72, 130, 170]) {
      const spec = buildMontage({ templateId: tpl.id, imageCount: count, bpm, durationMs: 30_000 });
      const segments = planSegments(spec);
      assert.equal(segments[0]!.startF, 0);
      let frames = 0;
      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i]!;
        assert.equal(seg.startF, frames, `${tpl.id} segment ${i} décalé`);
        assert.ok(seg.lenF > 0);
        if (i === 0) assert.equal(seg.transF, 0);
        if (seg.transF > 0) {
          assert.ok(seg.transF < seg.lenF && seg.transF < segments[i - 1]!.lenF, "transition trop longue");
        }
        frames += seg.lenF;
      }
      assert.equal(frames, toFrames(spec.durationMs), `${tpl.id} durée`);
      // Chaque image préparée est partagée sans perte : un plan = une sortie.
      const graph = buildBaseGraph({
        segments,
        inputOf: (source) => (source.kind === "image" ? source.image : source.kind === "grid" ? 20 : 21),
        inputCount: 22,
        audioInput: 30,
        durationMs: spec.durationMs,
      });
      for (let i = 0; i < segments.length; i += 1) {
        assert.ok(graph.includes(`[s${i}]`), `segment ${i} absent du graphe`);
      }
      assert.ok(graph.includes("[vout]") && graph.includes("[aout]"));
    }
  }
}

// Mouvements ffmpeg = aperçu en direct (shotTransform), image par image.
{
  const evalExpr = (expr: string, vars: Record<string, number>) => {
    const js = expr.replace(/\bPI\b/g, "Math.PI").replace(/\b(cos|pow|min)\(/g, "Math.$1(");
    const fn = new Function("clip", ...Object.keys(vars), `return (${js});`) as (...args: unknown[]) => number;
    return fn((v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), ...Object.values(vars));
  };
  const motions: ShotMotion[] = ["zoom-in", "zoom-out", "pan-left", "pan-right", "pan-up", "pan-down", "punch", "still"];
  const focuses = [
    { x: 0.5, y: 0.5, zoom: 1 },
    { x: 0.38, y: 0.36, zoom: 1.7 },
    { x: 0.62, y: 0.66, zoom: 1.9 },
  ];
  const iw = 1080;
  const ih = 1920;
  for (const motion of motions) {
    for (const focus of focuses) {
      const lenF = 37;
      const expr = zoompanExpr(motion, focus, lenF);
      for (const on of [0, 5, 18, 36]) {
        const want = shotTransform(motion, focus, on / (lenF - 1));
        const zoom = evalExpr(expr.z, { on });
        assert.ok(Math.abs(zoom - want.zoom) < 1e-4, `${motion} zoom`);
        const x = evalExpr(expr.x, { iw, zoom, on });
        const y = evalExpr(expr.y, { ih, zoom, on });
        assert.ok(Math.abs((x + iw / zoom / 2) / iw - want.cx) < 1e-4, `${motion} centre x`);
        assert.ok(Math.abs((y + ih / zoom / 2) / ih - want.cy) < 1e-4, `${motion} centre y`);
      }
    }
  }
}

console.log("product-video.test : OK");
