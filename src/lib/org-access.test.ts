import assert from "node:assert/strict";
import test from "node:test";

import { canResetPassword } from "./org-access";

test("le mot de passe d'un owner ne se réinitialise par personne", () => {
  assert.equal(canResetPassword("admin", "owner"), false);
  assert.equal(canResetPassword("owner", "owner"), false);
});

test("celui d'un admin : seulement par l'owner", () => {
  assert.equal(canResetPassword("owner", "admin"), true);
  assert.equal(canResetPassword("admin", "admin"), false);
});

test("celui d'un membre : owner et admin, jamais un autre membre", () => {
  assert.equal(canResetPassword("owner", "member"), true);
  assert.equal(canResetPassword("admin", null), true);
  assert.equal(canResetPassword("member", "member"), false);
  assert.equal(canResetPassword(null, null), false);
});
