import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSocialLink as link } from "./shop-social";

test("nom de compte ou lien de profil → lien de profil", () => {
  assert.equal(link("tiktok", "@amina"), "https://www.tiktok.com/@amina");
  assert.equal(link("instagram", "https://www.instagram.com/amina/?igsh=abc"), "https://www.instagram.com/amina");
  assert.equal(link("x", "https://twitter.com/amina"), "https://x.com/amina");
  assert.equal(link("facebook", "https://m.facebook.com/maison.amina"), "https://www.facebook.com/maison.amina");
});

test("lien collé sans https://", () => {
  assert.equal(link("tiktok", "www.tiktok.com/@amina"), "https://www.tiktok.com/@amina");
  assert.equal(link("facebook", "facebook.com/amina"), "https://www.facebook.com/amina");
});

test("liens de partage : gardés entiers, sans le suivi", () => {
  assert.equal(link("tiktok", "https://vm.tiktok.com/ZMabc12/"), "https://vm.tiktok.com/ZMabc12/");
  assert.equal(link("facebook", "https://www.facebook.com/share/1AbCd/?mibextid=x"), "https://www.facebook.com/share/1AbCd/");
  assert.equal(link("facebook", "https://www.facebook.com/profile.php?id=1000123&sk=about"), "https://www.facebook.com/profile.php?id=1000123");
});

test("refuse un autre site ou un texte avec des espaces", () => {
  assert.equal(link("tiktok", "https://exemple.com/@amina"), null);
  assert.equal(link("facebook", "javascript:alert(1)//"), "https://www.facebook.com/javascript:alert(1)");
  assert.equal(link("instagram", "maison amina"), null);
  assert.equal(link("x", "  "), null);
});
