/**
 * Protections du portefeuille, testées par les vraies routes HTTP.
 * Base de test obligatoire, serveur lancé sans clés externes :
 *   BASE_URL=http://localhost:3010 node --import tsx scripts/test-wallet-security.ts
 */
import "dotenv/config";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";

const BASE = process.env.BASE_URL ?? "http://localhost:3010";
if (!/test/.test(new URL(process.env.DATABASE_URL!).pathname)) {
  throw new Error("Refusé : DATABASE_URL n'est pas une base de test");
}

let passed = 0;
async function check(name: string, run: () => Promise<void>) {
  await run();
  passed += 1;
  console.log(`ok - ${name}`);
}

type Actor = { id: string; token: string; phone: string };
const PASSWORD = "MotDePasse-123";

async function call(actor: Actor | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data };
}

const stamp = String(Date.now()).slice(-5);
const NEW_PHONE = `+24389${stamp}11`;
let serial = 0;
async function signUp(name: string): Promise<Actor> {
  serial += 1;
  const phone = `+24381${String(Date.now()).slice(-5)}${String(serial).padStart(2, "0")}`;
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ name, phone, email: "", password: PASSWORD, dateOfBirth: "1990-01-01", country: "CD" }),
  });
  const data = (await res.json()) as { token?: string; user?: { id: string }; message?: string };
  assert.ok(data.token && data.user, `inscription : ${res.status} ${data.message ?? ""}`);
  return { id: data.user.id, token: data.token, phone };
}

const fund = (userId: string, cents: number) =>
  prisma.wallet.upsert({
    where: { userId },
    create: { userId, balanceCents: cents, usdCents: cents, buyerUsdCents: cents, currency: "USD" },
    update: { balanceCents: cents, usdCents: cents, buyerUsdCents: cents, vendorUsdCents: 0, courierUsdCents: 0 },
  });
const balance = async (userId: string) =>
  (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).usdCents;
const key = () => ({ "Idempotency-Key": randomUUID() });

async function main() {
  const alice = await signUp("Alice Test");
  const bob = await signUp("Bob Test");

  await check("changer de numéro sans mot de passe : refusé", async () => {
    const res = await call(alice, "PATCH", "/api/profile", { phone: NEW_PHONE });
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "CONTACT_PROOF_REQUIRED");
    assert.equal(res.data.method, "password");
  });
  await check("ajouter un e-mail sans mot de passe : refusé", async () => {
    const res = await call(alice, "PATCH", "/api/profile", { email: "voleur@exemple.cd" });
    assert.equal(res.status, 403);
    const claim = await call(alice, "POST", "/api/account/email-claim/request", { email: "voleur@exemple.cd" });
    assert.equal(claim.status, 403);
  });
  await check("mauvais mot de passe : refusé, rien n'est modifié", async () => {
    const res = await call(alice, "PATCH", "/api/profile", { phone: NEW_PHONE, currentPassword: "faux-faux" });
    assert.equal(res.status, 400);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: alice.id } });
    assert.equal(user.phone, alice.phone);
  });
  await check("un code ne remplace pas un mot de passe existant", async () => {
    const res = await call(alice, "POST", "/api/profile/security-code");
    assert.equal(res.status, 409);
  });
  await check("nom seul, ou numéro inchangé : aucune preuve demandée", async () => {
    assert.equal((await call(alice, "PATCH", "/api/profile", { name: "Alice B" })).status, 200);
    assert.equal((await call(alice, "PATCH", "/api/profile", { phone: alice.phone })).status, 200);
  });
  await check("bon mot de passe : modification acceptée", async () => {
    const res = await call(alice, "PATCH", "/api/profile", { phone: NEW_PHONE, currentPassword: PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.phone, NEW_PHONE);
  });

  await check("mot de passe provisoire : aucune route qui dépense", async () => {
    await fund(alice.id, 10_000);
    await prisma.verification.create({
      data: { identifier: `pwd-force-change:${alice.id}`, value: "REQUIRED", expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const routes: [string, object?][] = [
      ["/api/wallet/transfer"], ["/api/wallet/withdraw"], ["/api/wallet/deposit"], ["/api/cart/checkout"], ["/api/orders"],
      ["/api/wanted/x/offers/y/checkout"], ["/api/shipdeals/token/x/checkout"], ["/api/shipdeals/x/preorder"],
      ["/api/events/x/checkout"], ["/api/products/x/boost"], ["/api/shops/x/pro"], ["/api/growth/gifts"],
      ["/api/orders/x/vendor-cancel"], ["/api/partners/x/withdraw"],
      // Envois entre villes : les deux actions qui débitent l'acheteur.
      ["/api/shipments/x", { action: "accept", quoteId: "x", dueCents: 100 }],
      ["/api/shipments/x", { action: "request_delivery", cents: 100, currency: "USD" }],
    ];
    for (const [route, body = {}] of routes) {
      const res = await call(alice, "POST", route, body, key());
      assert.equal(res.data.code, "PASSWORD_CHANGE_REQUIRED", `${route} → ${res.status} ${JSON.stringify(res.data)}`);
    }
    const contact = await call(alice, "PATCH", "/api/profile", { phone: `+24389${stamp}22`, currentPassword: PASSWORD });
    assert.equal(contact.data.code, "PASSWORD_CHANGE_REQUIRED");
    assert.equal(await balance(alice.id), 10_000);
    await prisma.verification.deleteMany({ where: { identifier: `pwd-force-change:${alice.id}` } });
  });

  await check("non-régression : transfert, dépôt simulé et retrait (hors production)", async () => {
    await fund(alice.id, 10_000);
    const moved = await call(alice, "POST", "/api/wallet/transfer", { amountCents: 1_000, beneficiaryUserId: bob.id }, key());
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(await balance(alice.id), 9_000);
    const started = await call(alice, "POST", "/api/wallet/deposit", { action: "initiate", amountCents: 500, provider: "MPESA", phone: "+243812345678" }, key());
    assert.equal(started.status, 200, JSON.stringify(started.data));
    const confirmed = await call(alice, "POST", "/api/wallet/deposit", { action: "confirm", transactionId: started.data.transactionId });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
    assert.ok((await balance(alice.id)) > 9_000);
    const before = await balance(alice.id);
    const out = await call(alice, "POST", "/api/wallet/withdraw", { bucket: "BUYER", amountCents: 500, provider: "MPESA", phone: "+243812345678" }, key());
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.equal(await balance(alice.id), before - 500);
  });

  const start = new Date(Date.now() + 7 * 86_400_000);
  const event = await prisma.event.create({
    data: {
      title: "Concert test", description: "test", venue: "Salle", city: "Kinshasa",
      organizerName: "Bob", organizerUserId: bob.id, createdByUserId: bob.id, currency: "USD", status: "ON_SALE",
      startsAt: start, endsAt: new Date(start.getTime() + 3_600_000),
      ticketTypes: { create: { name: "Normal", priceCents: 1_000, quota: 100 } },
    } as never,
    include: { ticketTypes: true } as never,
  }) as unknown as { id: string; ticketTypes: { id: string }[] };

  await check("billets : deux envois simultanés puis un rejeu ne font qu'un achat", async () => {
    await fund(alice.id, 10_000);
    const same = key();
    const body = { ticketTypeId: event.ticketTypes[0].id, qty: 1, acceptedNonRefundable: true };
    const buy = () => call(alice, "POST", `/api/events/${event.id}/checkout`, body, same);
    const both = await Promise.all([buy(), buy()]);
    const again = await buy();
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.deepEqual(both.map((res) => res.status), [200, 200], JSON.stringify(both));
    assert.equal(both[0].data.tickets[0].id, both[1].data.tickets[0].id);
    assert.equal(await prisma.ticket.count({ where: { eventId: event.id } }), 1);
    assert.equal(await balance(alice.id), 9_000);
    const other = await call(alice, "POST", `/api/events/${event.id}/checkout`, body, key());
    assert.equal(other.status, 200);
    assert.equal(await balance(alice.id), 8_000);
  });

  const organization = await prisma.organization.findFirstOrThrow();
  const shop = await prisma.shop.create({
    data: { organizationId: organization.id, name: `Boutique Test ${stamp}`, slug: `boutique-${Date.now()}`, ownerUserId: bob.id, currency: "USD" },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: "Sac", priceCents: 2_000, category: "autre", images: [] } as never,
  });
  const boost = (days: number, headers: Record<string, string> = {}) =>
    call(bob, "POST", `/api/products/${product.id}/boost`, { days }, headers);

  await check("ShopBoost sans clé (application installée) : double envoi débité une fois", async () => {
    await fund(bob.id, 100_000);
    const both = await Promise.all([boost(1), boost(1)]);
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], JSON.stringify(both));
    const spent = 100_000 - (await balance(bob.id));
    assert.equal(spent, both.find((res) => res.status === 200)!.data.totalCents);
  });
  await check("ShopBoost avec clé : le rejeu rend la même réponse sans débiter", async () => {
    await fund(bob.id, 100_000);
    const same = key();
    const both = await Promise.all([boost(3, same), boost(3, same)]);
    assert.deepEqual(both.map((res) => res.status), [200, 200], JSON.stringify(both));
    const first = both[0];
    const left = await balance(bob.id);
    assert.equal(100_000 - left, first.data.totalCents, "un seul débit");
    const again = await boost(3, same);
    assert.equal(again.status, 200);
    assert.equal(again.data.balanceAfterCents, first.data.balanceAfterCents);
    assert.equal(await balance(bob.id), left);
    const second = await boost(3, key());
    assert.equal(second.status, 200, "un nouvel achat voulu reste possible");
    assert.ok((await balance(bob.id)) < left);
  });

  console.log(`\n${passed} tests OK`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
