import assert from "node:assert/strict";
import {
  cameraPublishOptions,
  LIVE_QUALITY_PROFILES,
  micConstraintsFor,
  micPublishOptions,
  profileForChoice,
  selfieConstraintsForProfile,
  uploadGbPerHour,
  usableWidth,
  viewHeight,
} from "./live-quality";

// Automatique : Full HD, sauf si le diffuseur paie peut-être ses données.
assert.equal(profileForChoice("auto", false), "high");
assert.equal(profileForChoice("auto", true), "standard");
assert.equal(profileForChoice("high", true), "high");
assert.equal(profileForChoice("economy", false), "economy");

// Une bande découpée dans une image paysage vaut moins qu'une image droite.
assert.equal(usableWidth(1080, 1920), 1080);
assert.equal(usableWidth(720, 1280), 720);
assert.equal(usableWidth(1080, 1080), 607.5);
assert.equal(usableWidth(1920, 1080), 607.5);

// Caméra demandée : avant ou arrière, à la taille du profil.
const back = selfieConstraintsForProfile("high", "environment");
assert.deepEqual(back.facingMode, { ideal: "environment" });
assert.deepEqual(selfieConstraintsForProfile().facingMode, { ideal: "user" });

// Une image HD ne part jamais au débit Full HD ; une image Full HD, si.
const full = LIVE_QUALITY_PROFILES.high.maxBitrate;
const hd = LIVE_QUALITY_PROFILES.standard.maxBitrate;
const sent = (width: number, height: number) =>
  cameraPublishOptions("high", { width, height }).videoEncoding.maxBitrate;
assert.equal(sent(1080, 1920), full);
assert.equal(sent(1920, 1080), full);
assert.equal(sent(720, 1280), hd);
assert.equal(cameraPublishOptions("high", null).videoEncoding.maxBitrate, full);

// Économie : les petites tailles baissent aussi, et l'heure coûte moins.
const lowest = (id: "economy" | "standard") =>
  cameraPublishOptions(id, null).videoSimulcastLayers[0].encoding.maxBitrate;
assert.equal(lowest("economy"), lowest("standard") / 2);
assert.ok(uploadGbPerHour("economy") < uploadGbPerHour("standard"));
assert.ok(uploadGbPerHour("standard") < uploadGbPerHour("high"));

// Un live Full HD garde une vraie image HD pour les données mobiles.
const middle = (id: "high" | "standard") =>
  cameraPublishOptions(id, null).videoSimulcastLayers[1].width;
assert.equal(middle("high"), 720);
assert.equal(middle("standard"), 540);

// Spectateur : la taille de son écran, HD au plus en données mobiles.
const phone = { width: 390, height: 780, pixelRatio: 3 };
assert.equal(viewHeight({ ...phone, mobileData: false }), 2340);
assert.equal(viewHeight({ ...phone, mobileData: true }), 1280);
assert.equal(viewHeight({ width: 1280, height: 720, pixelRatio: 1, mobileData: false }), 2276);
assert.equal(viewHeight({ width: 96, height: 128, pixelRatio: 2, mobileData: true }), 342);
assert.equal(viewHeight({ width: 0, height: 0, pixelRatio: 3, mobileData: true }), 1);

// Concert : son brut, sans coupure des silences. Voix : comme avant.
assert.deepEqual(Object.values(micConstraintsFor("concert")), [false, false, false]);
assert.deepEqual(Object.values(micConstraintsFor("voice")), [true, true, true]);
assert.equal("dtx" in micPublishOptions("voice"), false);
assert.deepEqual(micPublishOptions("concert").dtx, false);

console.log("live-quality: ok");
