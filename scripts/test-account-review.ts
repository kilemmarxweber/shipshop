/**
 * Code PIN et coordonnées changés en moins de 48 h : un admin valide la deuxième
 * demande. Mêmes conditions que test-wallet-pin.ts (base de test, serveur sans clés) :
 *   BASE_URL=http://localhost:3010 node --import tsx scripts/test-account-review.ts
 */
import "dotenv/config";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { ensureSystemOrganization } from "../src/lib/system-org";
import { hashOtp } from "../src/lib/password-reset";
import { prisma } from "../src/lib/prisma";
import { createCancelLink } from "../src/lib/security/wallet-pin/reset-link";

const BASE = process.env.BASE_URL ?? "http://localhost:3010";
if (!/test/.test(new URL(process.env.DATABASE_URL!).pathname)) {
  throw new Error("Refusé : DATABASE_URL n'est pas une base de test");
}
const PASSWORD = "MotDePasse-123";
const DAY = 24 * 3_600_000;
type Actor = { id: string; token: string; phone: string; install: string };
type Json = Record<string, unknown> & {
  code?: string;
  review?: string;
  reviewPending?: boolean;
  pendingResetAt?: string | null;
  user?: { name: string; phone: string | null };
  contactReview?: { phone?: string | null } | null;
  reviews?: { id: string; kind: string; userId: string; before: { phone: string }; after: { phone: string } }[];
};

let passed = 0;
async function check(name: string, run: () => Promise<void>) {
  await run();
  passed += 1;
  console.log(`ok - ${name}`);
}

async function call(actor: Actor | null, method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(actor
        ? { Authorization: `Bearer ${actor.token}`, "X-ShipShop-Install-Id": actor.install, "X-ShipShop-Client": "mobile" }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Json };
}

const stamp = String(Date.now()).slice(-5);
let serial = 0;
const newPhone = () => `+24384${stamp}${String((serial += 1)).padStart(2, "0")}`;
async function signUp(name: string, pin?: string): Promise<Actor> {
  const phone = newPhone();
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ name, phone, email: "", password: PASSWORD, dateOfBirth: "1990-01-01", country: "CD" }),
  });
  const data = (await res.json()) as { token?: string; user?: { id: string } };
  assert.ok(data.token && data.user, `inscription : ${res.status}`);
  const actor = { id: data.user.id, token: data.token, phone, install: `install-${randomUUID()}` };
  if (pin) assert.equal((await create(actor, pin)).status, 200);
  return actor;
}

const create = (actor: Actor, pin: string) =>
  call(actor, "POST", "/api/wallet/pin", { pin, confirmPin: pin, currentPassword: PASSWORD });
const change = (actor: Actor, currentPin: string, pin: string) =>
  call(actor, "PATCH", "/api/wallet/pin", { currentPin, pin, confirmPin: pin });
const move = (actor: Actor, phone: string, extra: object = {}) =>
  call(actor, "PATCH", "/api/profile", { phone, currentPassword: PASSWORD, ...extra });
async function forgot(actor: Actor, pin: string) {
  await prisma.verification.deleteMany({ where: { identifier: { startsWith: "pin-proof", endsWith: actor.id } } });
  await prisma.verification.create({
    data: { identifier: `pin-proof:${actor.id}`, value: hashOtp("246810"), expiresAt: new Date(Date.now() + 600_000) },
  });
  return call(actor, "POST", "/api/wallet/pin/reset", {
    pin, confirmPin: pin, currentPassword: PASSWORD, securityCode: "246810",
  });
}
const status = async (actor: Actor) => (await call(actor, "GET", "/api/wallet/pin")).data;
const phoneOf = async (actor: Actor) =>
  (await prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { phone: true } })).phone;
/** Le code est-il celui en place ? Se remplacer par lui-même ne prouverait rien : on gèle puis on dégèle. */
async function pinWorks(actor: Actor, pin: string) {
  await call(actor, "POST", "/api/wallet/freeze");
  const res = await fetch(`${BASE}/api/wallet/freeze`, {
    method: "DELETE",
    headers: { Origin: BASE, Authorization: `Bearer ${actor.token}`, "X-ShipShop-Install-Id": actor.install, "X-Wallet-Pin": pin },
  });
  return res.status === 200;
}

async function main() {
  const org = await ensureSystemOrganization();
  const team = async (name: string) => {
    const actor = await signUp(name, "7391");
    await prisma.member.deleteMany({ where: { userId: actor.id, organizationId: org.id } });
    await prisma.member.create({
      data: { id: randomUUID(), userId: actor.id, organizationId: org.id, role: "admin", createdAt: new Date() },
    });
    return actor;
  };
  const [admin, client] = [await team("Admin Essai"), await signUp("Client Essai")];
  const reviewOf = async (actor: Actor) =>
    (await call(admin, "GET", "/api/admin/security")).data.reviews!.find((row) => row.userId === actor.id);
  const decide = (by: Actor, reviewId: string, approve: boolean) =>
    call(by, "POST", "/api/admin/security", { action: "review", reviewId, approve });
  const later = (actor: Actor) =>
    prisma.verification.updateMany({
      where: { identifier: { startsWith: "recent-change:", endsWith: actor.id } },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

  await check("jamais de PIN : créé avec le bon mot de passe seulement, même après un changement de numéro", async () => {
    assert.equal((await move(client, newPhone())).status, 200);
    const wrong = await call(client, "POST", "/api/wallet/pin", { pin: "2580", confirmPin: "2580", currentPassword: "faux" });
    assert.equal(wrong.data.code, "OWNER_PROOF_INVALID");
    assert.equal((await status(client)).hasPin, false);
    assert.equal((await create(client, "2580")).status, 200);
    assert.ok(await pinWorks(client, "2580"));
    assert.equal(await reviewOf(client), undefined);
  });

  await check("numéro changé, puis PIN changé avant 48 h : un admin décide, l'ancien PIN reste", async () => {
    const res = await change(client, "2580", "1470");
    assert.deepEqual([res.status, res.data.reviewPending], [202, true], JSON.stringify(res.data));
    assert.ok((await pinWorks(client, "2580")) && !(await pinWorks(client, "1470")));
    const row = (await reviewOf(client))!;
    assert.equal(row.kind, "pin");
    assert.deepEqual([row.before.phone, row.after.phone], [client.phone, await phoneOf(client)], "l'admin voit l'ancien numéro");
    assert.ok(!/hash|scrypt/i.test(JSON.stringify(row)));
    assert.equal((await decide(client, row.id, true)).status, 403, "réservé aux admins");
    assert.equal((await decide(admin, row.id, true)).status, 200);
    assert.ok((await pinWorks(client, "1470")) && !(await pinWorks(client, "2580")));
    assert.equal((await status(client)).reviewPending, false);
    assert.equal((await decide(admin, row.id, true)).status, 409, "une seule décision");
  });

  await check("PIN oublié après un changement de numéro : validé, il attend encore la fin des 24 h", async () => {
    const res = await forgot(client, "3690");
    assert.deepEqual([res.status, res.data], [202, { pendingResetAt: null, reviewPending: true }]);
    assert.equal((await decide(admin, (await reviewOf(client))!.id, true)).status, 200);
    const wait = Date.parse((await status(client)).pendingResetAt!) - Date.now();
    assert.ok(wait > DAY - 120_000 && wait <= DAY, String(wait));
    assert.ok(await pinWorks(client, "1470"));
    assert.equal((await call(client, "DELETE", "/api/wallet/pin/reset")).data.pendingResetAt, null);
  });

  await check("demande de PIN annulée par le lien de l'e-mail, ou refusée : rien ne change", async () => {
    await forgot(client, "3690");
    const link = await createCancelLink(client.id, new Date(Date.now() + DAY));
    const path = `/api/wallet/pin/reset/${link!.href.split("/").pop()}`;
    assert.deepEqual((await call(null, "GET", path)).data, { pendingResetAt: null, reviewPending: true });
    assert.deepEqual((await call(null, "DELETE", path)).data, { pendingResetAt: null, reviewPending: false });
    assert.equal(await reviewOf(client), undefined);
    await change(client, "1470", "3690");
    assert.equal((await decide(admin, (await reviewOf(client))!.id, false)).status, 200);
    assert.ok(await pinWorks(client, "1470"));
    assert.equal((await status(client)).reviewPending, false);
    const old = await prisma.verification.count({ where: { identifier: { startsWith: "pin-reset-cancel:" }, value: client.id, expiresAt: { gt: new Date() } } });
    assert.equal(old, 0, "le lien ne sert plus après la décision");
  });

  await check("48 h passées : plus besoin d'un admin", async () => {
    await later(client);
    assert.equal((await change(client, "1470", "2580")).status, 200);
    assert.ok(await pinWorks(client, "2580"));
  });

  const other = await signUp("Autre Essai", "2580");
  await check("PIN changé, puis numéro : le numéro attend, le reste du profil s'enregistre", async () => {
    assert.equal((await change(other, "2580", "1470")).status, 200, "le PIN seul ne demande personne");
    const wanted = newPhone();
    const res = await move(other, wanted, { name: "Autre Nom" });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.ok(res.data.review);
    assert.deepEqual([res.data.user!.name, res.data.user!.phone, await phoneOf(other)], ["Autre Nom", other.phone, other.phone]);
    assert.equal((await call(other, "GET", "/api/profile")).data.contactReview!.phone, wanted);
    const row = (await reviewOf(other))!;
    assert.deepEqual([row.kind, row.before.phone, row.after.phone], ["contact", other.phone, wanted]);
    assert.equal((await decide(admin, row.id, false)).status, 200);
    assert.equal(await phoneOf(other), other.phone);
    assert.equal((await call(other, "GET", "/api/profile")).data.contactReview, null);
  });

  await check("numéro pris entre-temps : refus clair, la demande reste ; libre : appliqué, retraits suspendus", async () => {
    await move(other, newPhone());
    const taken = (await reviewOf(other))!;
    await prisma.user.update({ where: { id: client.id }, data: { phone: taken.after.phone } });
    assert.equal((await decide(admin, taken.id, true)).status, 409);
    assert.equal((await reviewOf(other))!.id, taken.id);
    await prisma.user.update({ where: { id: client.id }, data: { phone: client.phone } });
    assert.equal((await decide(admin, taken.id, true)).status, 200);
    assert.equal(await phoneOf(other), taken.after.phone);
    assert.ok((await status(other)).withdrawHoldUntil);
  });

  await check("les deux demandes en même temps : au moins une attend un admin", async () => {
    for (let round = 0; round < 3; round++) {
      const actor = await signUp("Ensemble", "2580");
      const [pin, contact] = await Promise.all([change(actor, "2580", "1470"), move(actor, newPhone())]);
      assert.ok(pin.data.reviewPending || contact.data.review, JSON.stringify([pin, contact]));
    }
  });

  await check("un admin ne valide pas sa propre demande", async () => {
    const second = await team("Admin Deux");
    assert.equal((await change(second, "7391", "1470")).status, 200);
    await move(second, newPhone());
    const { id } = (await reviewOf(second))!;
    assert.equal((await decide(second, id, true)).status, 403);
    assert.equal((await decide(admin, id, true)).status, 200);
  });

  await check("historique et notification des admins", async () => {
    const types = (await prisma.securityEvent.findMany({ select: { type: true }, distinct: ["type"] })).map((row) => row.type);
    for (const type of ["wallet_pin_review_requested", "contact_review_requested", "account_review_approved", "account_review_rejected"]) {
      assert.ok(types.includes(type), type);
    }
    assert.ok(await prisma.appNotice.count({ where: { userId: admin.id, title: "Demande à valider" } }));
  });

  console.log(`\n${passed} tests OK`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
