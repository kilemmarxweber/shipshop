/**
 * PIN financier, testé par les vraies routes HTTP.
 * Base de test obligatoire, serveur lancé sans clés externes, WALLET_PIN_PEPPER défini :
 *   BASE_URL=http://localhost:3010 node --import tsx scripts/test-wallet-pin.ts
 */
import "dotenv/config";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { assertChipShopOwner } from "../src/lib/kyc";
import { hashOtp } from "../src/lib/password-reset";
import { prisma } from "../src/lib/prisma";
import { createCancelLink } from "../src/lib/security/wallet-pin/reset-link";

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

type Actor = { id: string; token: string; phone: string; install: string; name: string };
type Headers_ = Record<string, string>;
const PASSWORD = "MotDePasse-123";

async function call(actor: Actor | null, method: string, path: string, body?: unknown, headers: Headers_ = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
      ...(actor?.install ? { "X-ShipShop-Install-Id": actor.install, "X-ShipShop-Client": "mobile" } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, data, cookie: res.headers.get("set-cookie") };
}

const stamp = String(Date.now()).slice(-5);
let serial = 0;
async function signUp(name: string): Promise<Actor> {
  serial += 1;
  const phone = `+24382${stamp}${String(serial).padStart(2, "0")}`;
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ name, phone, email: "", password: PASSWORD, dateOfBirth: "1990-01-01", country: "CD" }),
  });
  const data = (await res.json()) as { token?: string; user?: { id: string }; message?: string };
  assert.ok(data.token && data.user, `inscription : ${res.status} ${data.message ?? ""}`);
  return { id: data.user.id, token: data.token, phone, name, install: `install-${randomUUID()}` };
}
async function signInAgain(actor: Actor): Promise<Actor> {
  const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    // Compte par numéro : le numéro sert d'identifiant.
    body: JSON.stringify({ email: actor.phone, password: PASSWORD }),
  });
  const data = (await res.json()) as { token?: string; message?: string };
  assert.ok(data.token, `connexion : ${res.status} ${data.message ?? ""}`);
  return { ...actor, token: data.token };
}

const fund = (userId: string, cents: number) =>
  prisma.wallet.upsert({
    where: { userId },
    create: { userId, balanceCents: cents, usdCents: cents, buyerUsdCents: cents, currency: "USD" },
    update: { balanceCents: cents, usdCents: cents, buyerUsdCents: cents, vendorUsdCents: 0, courierUsdCents: 0 },
  });
const balance = async (userId: string) =>
  (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).usdCents;
const usd = (amountCents: number) => [{ currency: "USD", amountCents }];

async function challenge(actor: Actor, path: string, body: object, amounts = usd(1_000_000)) {
  return call(actor, "POST", "/api/wallet/challenge", { path, body, amounts });
}
const proof = (challengeId: string, pin: string, key: string = randomUUID()): Headers_ => ({
  "X-Payment-Challenge": challengeId,
  "X-Wallet-Pin": pin,
  "Idempotency-Key": key,
});
/** Défi puis opération, comme le feront les écrans. */
async function confirmed(actor: Actor, pin: string, path: string, body: object, amounts = usd(1_000_000)) {
  const open = await challenge(actor, path, body, amounts);
  assert.equal(open.status, 200, `défi ${path} : ${JSON.stringify(open.data)}`);
  return call(actor, "POST", path, body, proof(open.data.challengeId, pin));
}

const createPin = (actor: Actor, pin: string, extra: object = { currentPassword: PASSWORD }) =>
  call(actor, "POST", "/api/wallet/pin", { pin, confirmPin: pin, ...extra });
const pinRow = (userId: string) => prisma.financialPin.findUniqueOrThrow({ where: { userId } });
const unlockNow = (userId: string) =>
  prisma.financialPin.update({ where: { userId }, data: { lockedUntil: new Date(Date.now() - 1_000) } });
const givePinCode = async (userId: string, code: string) => {
  await prisma.verification.deleteMany({ where: { identifier: { startsWith: "pin-proof" } } });
  await prisma.verification.create({
    data: { identifier: `pin-proof:${userId}`, value: hashOtp(code), expiresAt: new Date(Date.now() + 600_000) },
  });
};

const TRANSFER = "/api/wallet/transfer";
const PIN = "2580";

async function main() {
  const alice = await signUp("Alice Pin");
  const bob = await signUp("Bob Pin");
  // Bob peut recevoir des cadeaux.
  await prisma.user.update({ where: { id: bob.id }, data: { liveAccessGrantedAt: new Date() } });
  const carol = await signUp("Carol Pin");
  const transferBody = { amountCents: 1_000, beneficiaryUserId: bob.id };
  const send = (actor: Actor, headers: Headers_, body: object = transferBody) =>
    call(actor, "POST", TRANSFER, body, headers);

  const start = new Date(Date.now() + 7 * 86_400_000);
  const event = (await prisma.event.create({
    data: {
      title: "Concert PIN", description: "test", venue: "Salle", city: "Kinshasa",
      organizerName: "Bob", organizerUserId: bob.id, createdByUserId: bob.id, currency: "USD", status: "ON_SALE",
      startsAt: start, endsAt: new Date(start.getTime() + 3_600_000),
      ticketTypes: { create: { name: "Normal", priceCents: 1_000, quota: 100 } },
    } as never,
    include: { ticketTypes: true } as never,
  })) as unknown as { id: string; ticketTypes: { id: string }[] };
  const organization = await prisma.organization.findFirstOrThrow();
  const shop = await prisma.shop.create({
    data: { organizationId: organization.id, name: `Boutique PIN ${stamp}`, slug: `pin-${Date.now()}`, ownerUserId: bob.id, currency: "USD" },
  });
  const makeProduct = (title: string) =>
    prisma.product.create({
      data: { shopId: shop.id, title, priceCents: 2_000, quantity: 20, status: "ACTIVE", category: "autre", images: [] },
    });
  const bag = await makeProduct("Sac");
  const hat = await makeProduct("Chapeau");
  const ticketPath = `/api/events/${event.id}/checkout`;
  const ticketBody = { ticketTypeId: event.ticketTypes[0].id, qty: 1, acceptedNonRefundable: true };
  const orderBody = { productId: bag.id, fulfillmentType: "PICKUP", contactPhone: "+243812345678" };

  await check("sans PIN, rien ne change : transfert sans confirmation", async () => {
    await fund(alice.id, 100_000);
    const res = await send(alice, { "Idempotency-Key": randomUUID() });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(await balance(alice.id), 99_000);
    const open = await challenge(alice, TRANSFER, transferBody);
    assert.equal(open.data.code, "PIN_NOT_SET");
  });

  await check("panier sans PIN : création demandée, rien n'est acheté", async () => {
    await fund(alice.id, 100_000);
    await prisma.cartItem.create({ data: { userId: alice.id, productId: hat.id, variantKey: "", quantity: 1 } });
    const body = { fulfillmentType: "PICKUP", contactPhone: "+243812345678" };
    const res = await call(alice, "POST", "/api/cart/checkout", body, { "Idempotency-Key": randomUUID() });
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "PIN_SETUP_REQUIRED", JSON.stringify(res.data));
    assert.equal(await balance(alice.id), 100_000);
    assert.equal(await prisma.order.count({ where: { buyerId: alice.id } }), 0);
    await prisma.cartItem.deleteMany({ where: { userId: alice.id } });
  });

  await check("mot de passe vérifié avant de choisir le code : rien n'est créé", async () => {
    const verify = (currentPassword: string) => call(alice, "POST", "/api/wallet/pin", { check: true, currentPassword });
    const wrong = await verify("faux-faux");
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.code, "OWNER_PROOF_INVALID");
    assert.equal((await verify(PASSWORD)).status, 200);
    assert.equal(await prisma.financialPin.count({ where: { userId: alice.id } }), 0);
  });

  await check("code du PIN : par e-mail si le compte en a un, sinon au téléphone", async () => {
    assert.equal((await call(alice, "GET", "/api/wallet/pin")).data.codeBy, "phone");
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: carol.id } });
    await prisma.user.update({ where: { id: carol.id }, data: { email: `carol-${stamp}@test.local` } });
    assert.equal((await call(carol, "GET", "/api/wallet/pin")).data.codeBy, "email");
    const sent = await call(carol, "POST", "/api/wallet/pin/code", { purpose: "reset" });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.equal(sent.data.email, "c•••@test.local");
    assert.equal(await prisma.verification.count({ where: { identifier: `pin-proof:${carol.id}` } }), 1);
    await prisma.verification.deleteMany({ where: { identifier: { startsWith: "pin-proof" } } });
    await prisma.user.update({ where: { id: carol.id }, data: { email } });
  });

  await check("création : mot de passe exigé, PIN simples et différents refusés", async () => {
    assert.equal((await createPin(alice, PIN, {})).data.code, "OWNER_PROOF_REQUIRED");
    assert.equal((await createPin(alice, PIN, { currentPassword: "faux-faux" })).data.code, "OWNER_PROOF_INVALID");
    for (const weak of ["0000", "1234", "1990", "0101"]) {
      assert.equal((await createPin(alice, weak)).data.code, "PIN_TOO_SIMPLE", weak);
    }
    const other = await call(alice, "POST", "/api/wallet/pin", { pin: PIN, confirmPin: "2581", currentPassword: PASSWORD });
    assert.equal(other.data.code, "PIN_MISMATCH");
    assert.equal(await prisma.financialPin.count({ where: { userId: alice.id } }), 0);
    const done = await createPin(alice, PIN);
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.hasPin, true);
    assert.ok(!(await pinRow(alice.id)).hash.includes(PIN));
    assert.equal((await createPin(alice, "1357")).data.code, "PIN_EXISTS");
  });

  await check("toutes les routes d'argent sans PIN : refusées, solde intact", async () => {
    await fund(alice.id, 100_000);
    const routes: [string, object?][] = [
      [TRANSFER, transferBody],
      ["/api/wallet/withdraw", { bucket: "BUYER", amountCents: 500, provider: "MPESA", phone: "+243812345678" }],
      ["/api/wallet/deposit", { action: "initiate", amountCents: 500, provider: "MPESA", phone: "+243812345678" }],
      ["/api/cart/checkout"], ["/api/orders", orderBody], ["/api/orders/x/vendor-cancel"],
      ["/api/wanted/x/offers/y/checkout"], ["/api/shipdeals/token/x/checkout"],
      ["/api/shipdeals/x/preorder", { action: "accept_fee" }], ["/api/shipdeals/x/preorder", { action: "cancel" }],
      ["/api/shipments/x", { action: "accept", quoteId: "x", dueCents: 100 }],
      ["/api/shipments/x", { action: "request_delivery", cents: 100, currency: "USD" }],
      [ticketPath, ticketBody], ["/api/shops/x/pro"], [`/api/products/${bag.id}/boost`, { days: 1 }],
      ["/api/growth/gifts", { toUserId: bob.id, kind: "SMALL" }], ["/api/growth/lives/x", { action: "gift" }],
      ["/api/partners/x/withdraw"],
    ];
    for (const [path, body = {}] of routes) {
      const res = await call(alice, "POST", path, body, { "Idempotency-Key": randomUUID() });
      assert.equal(res.data.code, "PIN_REQUIRED", `${path} → ${res.status} ${JSON.stringify(res.data)}`);
    }
    assert.equal(await balance(alice.id), 100_000);
    assert.equal(await prisma.order.count({ where: { buyerId: alice.id } }), 0);
    // Confirmer un dépôt déjà lancé n'est pas une dépense.
    const confirm = await call(alice, "POST", "/api/wallet/deposit", { action: "confirm", transactionId: "x" });
    assert.notEqual(confirm.data.code, "PIN_REQUIRED");
  });

  await check("sans session : la garde refuse elle-même", async () => {
    const bad = { ...alice, token: "jeton-inconnu" };
    for (const actor of [null, bad]) {
      const res = await call(actor, "POST", "/api/wallet/deposit", { action: "initiate", amountCents: 500 });
      assert.equal(res.status, 401, JSON.stringify(res.data));
    }
  });

  await check("bon PIN : transfert accepté, validation consommée, appareil noté", async () => {
    await fund(alice.id, 100_000);
    const res = await confirmed(alice, PIN, TRANSFER, transferBody, usd(1_000));
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(await balance(alice.id), 99_000);
    const row = await prisma.paymentChallenge.findFirstOrThrow({ where: { userId: alice.id }, orderBy: { createdAt: "desc" } });
    assert.ok(row.usedAt);
    assert.equal(await prisma.trustedDevice.count({ where: { userId: alice.id } }), 1);
  });

  await check("mauvais PIN : refusé, essais restants annoncés puis remis à zéro", async () => {
    const res = await confirmed(alice, "9999", TRANSFER, transferBody);
    assert.equal(res.data.code, "PIN_INVALID");
    assert.equal(res.data.attemptsLeft, 4);
    assert.equal(await balance(alice.id), 99_000);
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200);
    assert.equal((await pinRow(alice.id)).failedAttempts, 0);
  });

  await check("montant, bénéficiaire, opération, session ou appareil changés : refusés", async () => {
    await fund(alice.id, 100_000);
    const open = await challenge(alice, TRANSFER, transferBody, usd(1_000));
    const id = open.data.challengeId as string;
    const cases: [Actor, string, object][] = [
      [alice, TRANSFER, { ...transferBody, amountCents: 10_000 }],
      [alice, TRANSFER, { ...transferBody, beneficiaryUserId: carol.id }],
      [alice, "/api/wallet/withdraw", transferBody],
      [await signInAgain(alice), TRANSFER, transferBody],
      [{ ...alice, install: `install-${randomUUID()}` }, TRANSFER, transferBody],
    ];
    for (const [actor, path, body] of cases) {
      const res = await call(actor, "POST", path, body, proof(id, PIN));
      assert.equal(res.data.code, "CHALLENGE_INVALID", `${path} ${JSON.stringify(res.data)}`);
    }
    // La validation d'un autre compte ne sert à rien.
    assert.equal((await createPin(bob, "1357")).status, 200);
    assert.equal((await send(bob, proof(id, "1357"))).data.code, "CHALLENGE_INVALID");
    assert.equal(await balance(alice.id), 100_000);
    await prisma.financialPin.delete({ where: { userId: bob.id } });
  });

  await check("validation expirée : refusée", async () => {
    const open = await challenge(alice, TRANSFER, transferBody);
    await prisma.paymentChallenge.update({ where: { id: open.data.challengeId }, data: { expiresAt: new Date(Date.now() - 1) } });
    assert.equal((await send(alice, proof(open.data.challengeId, PIN))).data.code, "CHALLENGE_EXPIRED");
  });

  await check("double envoi puis rejeu : un seul transfert ; réutilisation refusée", async () => {
    await fund(alice.id, 100_000);
    const open = await challenge(alice, TRANSFER, transferBody, usd(1_000));
    const same = proof(open.data.challengeId, PIN);
    const both = await Promise.all([send(alice, same), send(alice, same)]);
    assert.ok(both.some((res) => res.status === 200), JSON.stringify(both));
    assert.ok(both.every((res) => [200, 409].includes(res.status)), JSON.stringify(both));
    assert.equal(await balance(alice.id), 99_000);
    const again = await send(alice, same);
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(await balance(alice.id), 99_000);
    assert.equal((await send(alice, proof(open.data.challengeId, PIN))).data.code, "CHALLENGE_USED");
    assert.equal(await balance(alice.id), 99_000);
  });

  await check("débit supérieur au montant confirmé : refusé partout, rien n'est pris", async () => {
    await fund(alice.id, 100_000);
    const tickets = await prisma.ticket.count({ where: { eventId: event.id } });
    const cases: [string, object][] = [
      [TRANSFER, transferBody],
      ["/api/wallet/withdraw", { bucket: "BUYER", amountCents: 500, provider: "MPESA", phone: "+243812345678" }],
      ["/api/wallet/deposit", { action: "initiate", amountCents: 500, provider: "MPESA", phone: "+243812345678" }],
      [ticketPath, ticketBody],
      ["/api/orders", orderBody],
      ["/api/growth/gifts", { toUserId: bob.id, kind: "SMALL" }],
    ];
    for (const [path, body] of cases) {
      const res = await confirmed(alice, PIN, path, body, usd(1));
      assert.equal(res.data.code, "AMOUNT_CHANGED", `${path} → ${res.status} ${JSON.stringify(res.data)}`);
    }
    assert.equal(await balance(alice.id), 100_000);
    assert.equal(await prisma.ticket.count({ where: { eventId: event.id } }), tickets);
    assert.equal(await prisma.order.count({ where: { buyerId: alice.id } }), 0);
  });

  await check("avec PIN : retrait, dépôt, billet, commande et cadeau passent", async () => {
    await fund(alice.id, 100_000);
    const out = await confirmed(alice, PIN, "/api/wallet/withdraw",
      { bucket: "BUYER", amountCents: 500, provider: "MPESA", phone: "+243812345678" }, usd(500));
    assert.equal(out.status, 200, JSON.stringify(out.data));
    assert.equal(await balance(alice.id), 99_500);
    const top = await confirmed(alice, PIN, "/api/wallet/deposit",
      { action: "initiate", amountCents: 500, provider: "MPESA", phone: "+243812345678" }, usd(500));
    assert.equal(top.status, 200, JSON.stringify(top.data));
    const ticket = await confirmed(alice, PIN, ticketPath, ticketBody, usd(1_000));
    assert.equal(ticket.status, 200, JSON.stringify(ticket.data));
    assert.equal(await balance(alice.id), 98_500);
    const order = await confirmed(alice, PIN, "/api/orders", orderBody, usd(5_000));
    assert.equal(order.status, 201, JSON.stringify(order.data));
    const gift = await confirmed(alice, PIN, "/api/growth/gifts", { toUserId: bob.id, kind: "SMALL" }, usd(5_000));
    assert.ok(gift.status < 300, JSON.stringify(gift.data));
    assert.ok((await balance(alice.id)) < 98_500 - 2_000 + 1);
  });

  await check("panier à deux articles : le total confirmé couvre les deux débits", async () => {
    await fund(alice.id, 100_000);
    await prisma.cartItem.createMany({
      data: [bag, hat].map((product) => ({ userId: alice.id, productId: product.id, variantKey: "", quantity: 1 })),
    });
    const body = { fulfillmentType: "PICKUP", contactPhone: "+243812345678" };
    const orders = await prisma.order.count({ where: { buyerId: alice.id } });
    const short = await confirmed(alice, PIN, "/api/cart/checkout", body, usd(2_500));
    assert.equal(short.data.code, "AMOUNT_CHANGED", JSON.stringify(short.data));
    assert.equal(await balance(alice.id), 100_000);
    assert.equal(await prisma.order.count({ where: { buyerId: alice.id } }), orders);
    const paid = await confirmed(alice, PIN, "/api/cart/checkout", body, usd(10_000));
    assert.ok(paid.status < 300, JSON.stringify(paid.data));
    assert.equal(await prisma.order.count({ where: { buyerId: alice.id } }), orders + 2);
    assert.ok((await balance(alice.id)) <= 96_000);
  });

  await check("boost : PIN du vendeur, montant insuffisant refusé", async () => {
    assert.equal((await createPin(bob, "1357")).status, 200);
    await fund(bob.id, 100_000);
    const path = `/api/products/${hat.id}/boost`;
    const short = await confirmed(bob, "1357", path, { days: 1 }, usd(1));
    assert.equal(short.data.code, "AMOUNT_CHANGED", JSON.stringify(short.data));
    assert.equal(await balance(bob.id), 100_000);
    const done = await confirmed(bob, "1357", path, { days: 1 }, usd(100_000));
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.ok((await balance(bob.id)) < 100_000);
  });

  await check("remboursement d'un billet par l'équipe : sans le PIN de l'organisateur", async () => {
    const { org } = await assertChipShopOwner(carol.id);
    const member = await prisma.member.create({
      data: { id: randomUUID(), userId: carol.id, organizationId: org.id, role: "admin", createdAt: new Date() },
    });
    const ticket = await prisma.ticket.findFirstOrThrow({ where: { eventId: event.id } });
    const request = await prisma.ticketRefundRequest.create({
      data: { ticketId: ticket.id, buyerUserId: alice.id, reason: "test" },
    });
    const before = await balance(alice.id);
    const res = await call(carol, "PATCH", "/api/admin/ticket-refunds", { id: request.id, action: "APPROVE" });
    assert.ok(res.status < 300, JSON.stringify(res.data));
    assert.ok((await balance(alice.id)) > before);
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).clawbackFailed, false);
    await prisma.member.delete({ where: { id: member.id } });
  });

  await check("50 essais en parallèle : au plus 5 codes vérifiés, puis blocage", async () => {
    assert.equal((await createPin(carol, "9041")).status, 200);
    await fund(carol.id, 10_000);
    const body = { amountCents: 500, beneficiaryUserId: bob.id };
    const open = await challenge(carol, TRANSFER, body);
    const results = await Promise.all(
      Array.from({ length: 50 }, () => send(carol, proof(open.data.challengeId, "8888"), body)),
    );
    const codes = results.map((res) => res.data.code);
    assert.ok(codes.filter((code) => code === "PIN_INVALID").length <= 4, codes.join());
    assert.ok(codes.every((code) => code === "PIN_INVALID" || code === "PIN_LOCKED"), codes.join());
    assert.equal((await pinRow(carol.id)).failedAttempts, 5);
    // Même le bon code attend la fin du blocage.
    assert.equal((await send(carol, proof(open.data.challengeId, "9041"), body)).data.code, "PIN_LOCKED");
    assert.equal(await balance(carol.id), 10_000);
  });

  await check("blocages progressifs puis désactivation au 10e essai", async () => {
    const wrong = () => call(carol, "PATCH", "/api/wallet/pin", { currentPin: "8888", pin: "2468", confirmPin: "2468" });
    const codes: string[] = [];
    for (let attempt = 6; attempt <= 10; attempt++) {
      await unlockNow(carol.id);
      codes.push((await wrong()).data.code);
    }
    assert.deepEqual(codes, ["PIN_INVALID", "PIN_LOCKED", "PIN_INVALID", "PIN_LOCKED", "PIN_DISABLED"]);
    await unlockNow(carol.id);
    const right = await call(carol, "PATCH", "/api/wallet/pin", { currentPin: "9041", pin: "2468", confirmPin: "2468" });
    assert.equal(right.data.code, "PIN_DISABLED");
    assert.equal((await challenge(carol, TRANSFER, transferBody)).data.code, "PIN_DISABLED");
  });

  const reset = (actor: Actor, pin: string, extra: object) =>
    call(actor, "POST", "/api/wallet/pin/reset", { pin, confirmPin: pin, ...extra });
  const elapse = (userId: string) =>
    prisma.financialPin.update({ where: { userId }, data: { pendingAt: new Date(Date.now() - 1_000) } });

  await check("PIN oublié : mot de passe ET code, puis 24 h d'attente", async () => {
    assert.equal((await reset(alice, "1357", {})).data.code, "OWNER_PROOF_REQUIRED");
    assert.equal((await reset(alice, "1357", { currentPassword: PASSWORD })).data.code, "OWNER_PROOF_REQUIRED");
    await givePinCode(alice.id, "111222");
    assert.equal((await reset(alice, "1357", { currentPassword: PASSWORD, securityCode: "000000" })).data.code, "OWNER_PROOF_INVALID");
    const done = await reset(alice, "1357", { currentPassword: PASSWORD, securityCode: "111222" });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    const wait = new Date(done.data.pendingResetAt).getTime() - Date.now();
    assert.ok(wait > 23 * 3_600_000 && wait <= 24 * 3_600_000);
    await fund(alice.id, 100_000);
    assert.equal((await confirmed(alice, "1357", TRANSFER, transferBody)).data.code, "PIN_INVALID");
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200, "l'ancien PIN reste valable");
    await elapse(alice.id);
    assert.equal((await confirmed(alice, "1357", TRANSFER, transferBody)).status, 200);
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).data.code, "PIN_INVALID");
  });

  await check("annulation d'une réinitialisation ; PIN désactivé récupéré après 24 h", async () => {
    await givePinCode(alice.id, "333444");
    assert.equal((await reset(alice, "8642", { currentPassword: PASSWORD, securityCode: "333444" })).status, 200);
    const cancelled = await call(alice, "DELETE", "/api/wallet/pin/reset");
    assert.equal(cancelled.data.pendingResetAt, null);
    assert.equal((await pinRow(alice.id)).pendingHash, null);

    // Lien de l'e-mail : sans connexion, lire n'annule rien, et seul le dernier lien vaut.
    await givePinCode(alice.id, "444555");
    const links = () => prisma.verification.count({ where: { identifier: { startsWith: "pin-reset-cancel:" }, value: alice.id } });
    assert.equal((await reset(alice, "8642", { currentPassword: PASSWORD, securityCode: "444555" })).status, 200);
    assert.equal(await links(), 1, "le lien part avec la demande");
    const { pendingAt } = await pinRow(alice.id);
    const pathOf = async () => `/api/wallet/pin/reset/${(await createCancelLink(alice.id, pendingAt!))!.href.split("/").pop()}`;
    const [stale, link] = [await pathOf(), await pathOf()];
    assert.equal(await links(), 1);
    assert.equal((await call(null, "DELETE", stale)).data.code, "LINK_EXPIRED");
    assert.equal((await call(null, "DELETE", "/api/wallet/pin/reset/lien-invente-de-toutes-pieces")).status, 410);
    assert.equal((await call(null, "GET", link)).data.pendingResetAt, pendingAt!.toISOString());
    assert.ok((await pinRow(alice.id)).pendingHash, "ouvrir le lien n'annule pas");
    const stopped = await call(null, "DELETE", link);
    assert.deepEqual([stopped.status, stopped.data], [200, { pendingResetAt: null, reviewPending: false }]);
    assert.equal((await pinRow(alice.id)).pendingHash, null);
    assert.equal((await call(null, "DELETE", link)).status, 200, "deuxième appui sans erreur");

    await givePinCode(carol.id, "555666");
    assert.equal((await reset(carol, "7531", { currentPassword: PASSWORD, securityCode: "555666" })).status, 200);
    assert.equal((await challenge(carol, TRANSFER, transferBody)).data.code, "PIN_DISABLED");
    await elapse(carol.id);
    const status = await call(carol, "GET", "/api/wallet/pin");
    assert.equal(status.data.disabled, false);
    assert.equal((await confirmed(carol, "7531", TRANSFER, { amountCents: 500, beneficiaryUserId: bob.id })).status, 200);
  });

  await check("changement de PIN avec le PIN actuel", async () => {
    const res = await call(alice, "PATCH", "/api/wallet/pin", { currentPin: "1357", pin: PIN, confirmPin: PIN });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200);
  });

  await check("gel : immédiat sans PIN, levé seulement avec le PIN", async () => {
    await fund(alice.id, 100_000);
    const open = await challenge(alice, TRANSFER, transferBody);
    assert.equal((await call(alice, "POST", "/api/wallet/freeze")).data.frozen, true);
    assert.equal((await send(alice, proof(open.data.challengeId, PIN))).data.code, "WALLET_FROZEN");
    assert.equal((await challenge(alice, TRANSFER, transferBody)).data.code, "WALLET_FROZEN");
    const bad = await call(alice, "DELETE", "/api/wallet/freeze", undefined, { "X-Wallet-Pin": "9999" });
    assert.equal(bad.data.code, "PIN_INVALID");
    const good = await call(alice, "DELETE", "/api/wallet/freeze", undefined, { "X-Wallet-Pin": PIN });
    assert.equal(good.data.frozen, false);
    assert.equal(await balance(alice.id), 100_000);
  });

  await check("appareil perdu : retiré, sa session fermée, ses paiements refusés", async () => {
    const lost = { ...(await signInAgain(alice)), install: `install-${randomUUID()}` };
    assert.equal((await confirmed(lost, PIN, TRANSFER, transferBody)).status, 200);
    const list = await call(alice, "GET", "/api/wallet/devices");
    const target = list.data.devices.find((device: { current: boolean }) => !device.current);
    assert.ok(target, JSON.stringify(list.data));
    const refused = await call(alice, "POST", `/api/wallet/devices/${target.id}`, { action: "revoke" });
    assert.equal(refused.data.code, "PIN_INVALID");
    const done = await call(alice, "POST", `/api/wallet/devices/${target.id}`, { action: "revoke" }, { "X-Wallet-Pin": PIN });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    const left = await balance(alice.id);
    const after = await send(lost, proof("x", PIN));
    assert.ok([401, 403].includes(after.status), JSON.stringify(after));
    // Même reconnecté sur cet appareil : refusé.
    const back = { ...(await signInAgain(alice)), install: lost.install };
    assert.equal((await challenge(back, TRANSFER, transferBody)).data.code, "DEVICE_REVOKED");
    assert.equal(await balance(alice.id), left);
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200, "l'appareil gardé fonctionne");
  });

  await check("navigateur sans identifiant : un cookie d'appareil lie la validation", async () => {
    const web = { ...alice, install: "" };
    const open = await challenge(web, TRANSFER, transferBody);
    assert.equal(open.status, 200, JSON.stringify(open.data));
    const cookie = /shipshop_device=[^;]+/.exec(open.cookie ?? "")?.[0];
    assert.ok(cookie, open.cookie ?? "pas de cookie");
    assert.equal((await send(web, proof(open.data.challengeId, PIN))).data.code, "CHALLENGE_INVALID");
    const res = await send(web, { ...proof(open.data.challengeId, PIN), Cookie: cookie });
    assert.equal(res.status, 200, JSON.stringify(res.data));
  });

  await check("après un changement de numéro : retraits et transferts suspendus 24 h, achats permis", async () => {
    await fund(alice.id, 100_000);
    // PIN changé plus haut : sans cela, un admin devrait valider (test-account-review.ts).
    await prisma.verification.deleteMany({ where: { identifier: `recent-change:pin:${alice.id}` } });
    const early = await challenge(alice, TRANSFER, transferBody);
    const moved = await call(alice, "PATCH", "/api/profile", { phone: `+24383${stamp}77`, currentPassword: PASSWORD });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal((await send(alice, proof(early.data.challengeId, PIN))).data.code, "WITHDRAWAL_HOLD");
    for (const [path, body] of [
      [TRANSFER, transferBody],
      ["/api/wallet/withdraw", { bucket: "BUYER", amountCents: 500, provider: "MPESA", phone: "+243812345678" }],
    ] as const) {
      assert.equal((await challenge(alice, path, body)).data.code, "WITHDRAWAL_HOLD", path);
    }
    assert.equal(await balance(alice.id), 100_000);
    assert.equal((await confirmed(alice, PIN, ticketPath, ticketBody)).status, 200);
  });

  const REVIEW = "/api/admin/security/contact-changes";
  const boss = await signUp("Admin Revue");
  const { org } = await assertChipShopOwner(boss.id);
  await prisma.member.create({
    data: { id: randomUUID(), userId: boss.id, organizationId: org.id, role: "admin", createdAt: new Date() },
  });
  const review = async (userId: string) =>
    (await call(boss, "GET", REVIEW)).data.items.find((item: { userId: string }) => item.userId === userId);
  const decide = (action: string, userId: string, reason = "appel à l'ancien numéro") =>
    call(boss, "POST", REVIEW, { action, userId, reason });
  const holdOf = async (userId: string) =>
    (await prisma.financialPin.findUniqueOrThrow({ where: { userId } })).withdrawHoldUntil;
  const move = (actor: Actor, suffix: string) =>
    call(actor, "PATCH", "/api/profile", { phone: `+24383${stamp}${suffix}`, currentPassword: PASSWORD });
  const hoursFromNow = (date: Date | null) => (date!.getTime() - Date.now()) / 3_600_000;

  await check("admin : voit l'ancien et le nouveau numéro ; les autres sont refusés", async () => {
    assert.equal((await call(alice, "GET", REVIEW)).status, 403);
    assert.equal((await call(null, "GET", REVIEW)).status, 401);
    assert.equal((await call(alice, "POST", REVIEW, { action: "release", userId: alice.id, reason: "moi" })).status, 403);
    const item = await review(alice.id);
    assert.equal(item.status, "held");
    assert.equal(item.change.before.phone, alice.phone);
    assert.equal(item.change.after.phone, `+24383${stamp}77`);
    assert.equal(item.change.proof, "password");
  });

  await check("admin : autorise, le transfert repasse tout de suite", async () => {
    assert.equal((await decide("release", alice.id, "x")).status, 400);
    assert.equal((await decide("release", alice.id)).status, 200);
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200);
    const item = await review(alice.id);
    assert.equal(item.status, "released_by_admin");
    assert.equal(item.decision.actorName, "Admin Revue");
    assert.equal((await decide("release", alice.id)).data.code, "NO_HOLD");
  });

  await check("admin : bloque ; un nouveau changement ne raccourcit pas ; puis autorise", async () => {
    assert.equal((await decide("block", alice.id)).status, 200);
    assert.equal((await move(alice, "78")).status, 200);
    assert.ok((await holdOf(alice.id))!.getUTCFullYear() >= 9998);
    const refused = await challenge(alice, TRANSFER, transferBody);
    assert.equal(refused.data.code, "WITHDRAWAL_HOLD");
    assert.equal(refused.data.review, true);
    const blocked = await review(alice.id);
    assert.equal(blocked.status, "blocked");
    // Posé avant le dernier changement, le blocage garde son auteur.
    assert.equal(blocked.decision.actorName, "Admin Revue");
    assert.equal((await decide("release", alice.id)).status, 200);
    assert.equal(await holdOf(alice.id), null);
  });

  await check("délai réglé par l'admin ; libération seule une fois passé", async () => {
    for (const hours of [0, 169, 1.5]) {
      assert.equal((await call(boss, "POST", REVIEW, { action: "set_delay", hours })).status, 400, String(hours));
    }
    assert.equal((await call(alice, "POST", REVIEW, { action: "set_delay", hours: 1 })).status, 403);
    assert.equal((await call(boss, "POST", REVIEW, { action: "set_delay", hours: 2 })).status, 200);
    assert.equal((await call(boss, "GET", REVIEW)).data.holdHours, 2);
    assert.equal((await move(alice, "79")).status, 200);
    const hours = hoursFromNow(await holdOf(alice.id));
    assert.ok(hours > 1.9 && hours <= 2, String(hours));
    // Le temps passe.
    await prisma.financialPin.update({ where: { userId: alice.id }, data: { withdrawHoldUntil: new Date(Date.now() - 1_000) } });
    assert.equal((await confirmed(alice, PIN, TRANSFER, transferBody)).status, 200);
    assert.equal((await review(alice.id)).status, "released");
    await call(boss, "POST", REVIEW, { action: "set_delay", hours: 24 });
  });

  await check("code PIN créé après un changement : la suspension s'applique quand même", async () => {
    const dan = await signUp("Dan Pin");
    assert.equal((await move(dan, "81")).status, 200);
    assert.equal((await review(dan.id)).status, "no_pin");
    assert.equal((await decide("block", dan.id)).data.code, "PIN_NOT_SET");
    const made = await call(dan, "POST", "/api/wallet/pin", { pin: "2580", confirmPin: "2580", currentPassword: PASSWORD });
    assert.ok(made.status < 300, JSON.stringify(made.data));
    assert.ok(hoursFromNow(await holdOf(dan.id)) > 23);
    assert.equal((await review(dan.id)).status, "held");
  });

  await check("admin : ne décide pas pour son propre compte", async () => {
    assert.equal((await decide("release", boss.id)).data.code, "OWN_ACCOUNT");
    assert.equal((await decide("block", boss.id)).data.code, "OWN_ACCOUNT");
  });

  await check("code envoyé : sa validité est annoncée, et il est refusé une fois expiré", async () => {
    const eve = await signUp("Eve Code");
    const place = async (identifier: string, expiresInMs: number) => {
      await prisma.verification.deleteMany({ where: { identifier } });
      await prisma.verification.create({
        data: { identifier, value: hashOtp("246810"), expiresAt: new Date(Date.now() + expiresInMs) },
      });
    };
    const asked = await call(null, "POST", "/api/auth/password-reset/request", { identifier: eve.phone });
    assert.equal(asked.data.expiresInMinutes, 15);
    const confirmReset = () =>
      call(null, "POST", "/api/auth/password-reset/confirm", {
        identifier: eve.phone, code: "246810", password: PASSWORD, confirmPassword: PASSWORD,
      });
    await place(`pwd-reset:${eve.id}`, -1_000);
    assert.equal((await confirmReset()).data.code, "OTP_EXPIRED");
    await place(`pwd-reset:${eve.id}`, 60_000);
    assert.equal((await confirmReset()).status, 200);

    const back = await signInAgain(eve);
    const made = await call(back, "POST", "/api/wallet/pin", { pin: PIN, confirmPin: PIN, currentPassword: PASSWORD });
    assert.ok(made.status < 300, JSON.stringify(made.data));
    const proofs = { currentPassword: PASSWORD, securityCode: "246810" };
    await place(`pin-proof:${eve.id}`, -1_000);
    assert.equal((await reset(back, "1357", proofs)).data.code, "OWNER_PROOF_INVALID");
    await place(`pin-proof:${eve.id}`, 60_000);
    assert.equal((await reset(back, "1357", proofs)).status, 200);
  });

  await check("historique : changements tracés, sans aucun PIN", async () => {
    const events = await prisma.securityEvent.findMany({ where: { userId: alice.id } });
    const text = JSON.stringify(events);
    for (const type of ["wallet_pin_created", "wallet_pin_reset_requested", "wallet_frozen", "wallet_device_revoked"]) {
      assert.ok(text.includes(type), type);
    }
    assert.ok(!text.includes(`"${PIN}"`));
  });

  console.log(`\n${passed} tests OK`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
