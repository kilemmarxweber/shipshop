/**
 * Déblocage par le support, testé par les vraies routes HTTP.
 * Base de test obligatoire, serveur lancé sans clés externes, WALLET_PIN_PEPPER défini :
 *   BASE_URL=http://localhost:3010 node --import tsx scripts/test-support-unblock.ts
 */
import "dotenv/config";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { assertChipShopOwner } from "../src/lib/kyc";
import { hashOtp } from "../src/lib/password-reset";
import { prisma } from "../src/lib/prisma";

const BASE = process.env.BASE_URL ?? "http://localhost:3010";
if (!/test/.test(new URL(process.env.DATABASE_URL!).pathname)) {
  throw new Error("Refusé : DATABASE_URL n'est pas une base de test");
}

const PASSWORD = "MotDePasse-123";
const URL_ = "/api/admin/security/unblock";
let passed = 0;
async function check(name: string, run: () => Promise<void>) {
  await run();
  passed += 1;
  console.log(`ok - ${name}`);
}

type Actor = { id: string; token: string; phone: string };
async function call(actor: Actor | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const stamp = String(Date.now()).slice(-5);
let serial = 0;
async function signUp(name: string): Promise<Actor> {
  serial += 1;
  const phone = `+24387${stamp}${String(serial).padStart(2, "0")}`;
  const res = await call(null, "POST", "/api/auth/sign-up/email", {
    name, phone, email: "", password: PASSWORD, dateOfBirth: "1990-01-01", country: "CD",
  });
  assert.ok(res.data.token, `inscription : ${res.status} ${res.data.message ?? ""}`);
  return { id: res.data.user.id, token: res.data.token, phone };
}

async function main() {
  const boss = await signUp("Admin Support");
  const { org } = await assertChipShopOwner(boss.id);
  await prisma.member.create({
    data: { id: randomUUID(), userId: boss.id, organizationId: org.id, role: "admin", createdAt: new Date() },
  });
  const paul = await signUp("Paul Bloqué");
  const made = await call(paul, "POST", "/api/wallet/pin", { pin: "2580", confirmPin: "2580", currentPassword: PASSWORD });
  assert.ok(made.status < 300, JSON.stringify(made.data));

  const change = (from: string, to: string) =>
    call(paul, "PATCH", "/api/wallet/pin", { currentPin: from, pin: to, confirmPin: to });
  const unblock = (action: string, userId = paul.id, reason = "appel au numéro du compte") =>
    call(boss, "POST", URL_, { action, userId, reason });
  const search = async () => (await call(boss, "GET", `${URL_}?q=${encodeURIComponent(paul.phone)}`)).data.account;
  const listed = async () =>
    (await call(boss, "GET", URL_)).data.blocked.some((row: { userId: string }) => row.userId === paul.id);

  await check("réservé à l'équipe", async () => {
    assert.equal((await call(null, "GET", URL_)).status, 401);
    assert.equal((await call(paul, "GET", URL_)).status, 403);
    assert.equal((await call(paul, "POST", URL_, { action: "pin", userId: paul.id, reason: "moi" })).status, 403);
  });

  await check("10 essais faux : PIN désactivé, puis débloqué par le support", async () => {
    await prisma.financialPin.update({ where: { userId: paul.id }, data: { failedAttempts: 9 } });
    assert.equal((await change("0000", "1357")).data.code, "PIN_DISABLED");
    assert.equal((await change("2580", "1357")).data.code, "PIN_DISABLED");
    assert.ok(await listed());
    assert.equal((await search()).pin.disabled, true);
    assert.equal((await unblock("pin", paul.id, "x")).status, 400);
    assert.equal((await unblock("pin")).status, 200);
    assert.equal((await listed()), false);
    assert.equal((await change("2580", "1357")).status, 200);
  });

  await check("blocage temporaire du PIN levé ; rien à lever ensuite", async () => {
    await prisma.financialPin.update({
      where: { userId: paul.id },
      data: { failedAttempts: 5, lockedUntil: new Date(Date.now() + 900_000) },
    });
    assert.equal((await change("1357", "2468")).data.code, "PIN_LOCKED");
    assert.equal((await unblock("pin")).status, 200);
    assert.equal((await change("1357", "2468")).status, 200);
    assert.equal((await unblock("pin")).status, 409);
  });

  await check("5 mots de passe faux : connexion bloquée, puis débloquée", async () => {
    const signIn = (password: string) =>
      call(null, "POST", "/api/auth/sign-in/email", { email: paul.phone, password });
    for (let i = 0; i < 5; i += 1) await signIn("mauvais-mot-de-passe");
    assert.equal((await signIn(PASSWORD)).status, 429);
    assert.ok((await search()).loginLockedUntil);
    assert.equal((await unblock("login")).status, 200);
    assert.equal((await search()).loginLockedUntil, null);
    assert.equal((await signIn(PASSWORD)).status, 200);
    assert.equal((await unblock("login")).status, 409);
  });

  await check("code oublié : le support active le nouveau sans attendre 24 h", async () => {
    await prisma.verification.create({
      data: { identifier: `pin-proof:${paul.id}`, value: hashOtp("246810"), expiresAt: new Date(Date.now() + 60_000) },
    });
    const asked = await call(paul, "POST", "/api/wallet/pin/reset", {
      pin: "8642", confirmPin: "8642", currentPassword: PASSWORD, securityCode: "246810",
    });
    assert.equal(asked.status, 200, JSON.stringify(asked.data));
    assert.ok((await search()).pin.newPinAt);
    assert.equal((await unblock("activate_pin")).status, 200);
    assert.equal((await change("8642", "9173")).status, 200);
    assert.equal((await unblock("activate_pin")).status, 409);
  });

  await check("pas pour son propre compte ; compte inconnu ; décisions tracées sans PIN", async () => {
    assert.equal((await unblock("pin", boss.id)).status, 403);
    assert.equal((await call(boss, "GET", `${URL_}?q=personne%40exemple.com`)).status, 404);
    const events = await prisma.securityEvent.findMany({ where: { userId: paul.id, type: "support_unblock" } });
    assert.equal(events.length, 4);
    const text = JSON.stringify(events);
    assert.ok(text.includes("Admin Support") && !/2580|1357|2468|8642/.test(text.replace(/"(createdAt|id|userId|actorId)":"[^"]*"/g, "")));
  });

  console.log(`\n${passed} tests OK`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
