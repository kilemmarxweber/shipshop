/**
 * Article livré qui pose problème : chaque trajet en plus est une course payée
 * par le client (rapporter l'article, le livrer à nouveau). Base de TEST et
 * serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-issue-run-api.ts
 */
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/test|_check$/i.test(dbName)) {
  console.error("Refus : ce test écrit des données, il faut une base de test (nom *_check ou *test*).");
  process.exit(2);
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const { runCourierRetryJob } = await import("../src/lib/delivery/courier-retry-job");
  const tag = `irun-${Date.now().toString(36)}`;
  let failed = 0;
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  ✗ ${name}\n      ${error instanceof Error ? error.message : error}`);
    }
  }
  let phone = Math.floor(Math.random() * 9_000_000);
  async function mkUser(role: string) {
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${role} ${tag}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    phone += 1;
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, phone: `+24397${String(phone).padStart(7, "0")}` },
    });
    const raw = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
    };
    return { id: user.id, raw };
  }
  type User = Awaited<ReturnType<typeof mkUser>>;

  console.log(`Courses après un signalement — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const [seller, buyer, rider, rider2, admin, stranger] = await Promise.all(
    ["seller", "buyer", "rider", "second", "admin", "x"].map(mkUser) as [Promise<User>, Promise<User>, Promise<User>, Promise<User>, Promise<User>, Promise<User>],
  );
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: admin.id, organizationId: system.id, role: "admin" } });
  // Une ville que les autres scénarios n'utilisent pas : leurs livreurs n'y sont pas proposés.
  const city = await prisma.city.findFirstOrThrow({ where: { countryIso: "CD", name: "Mbandaka" } });
  await prisma.courier.updateMany({ where: { name: { contains: "irun-" } }, data: { isAvailable: false } });
  await prisma.companyDeliveryRate.deleteMany({ where: { cityId: city.id } });
  const zoneData = { cityId: city.id, commune: "Wangata", kind: "CENTER" as const, baseCents: 200, ratePerKmCents: 50, isActive: true };
  const zone = await prisma.deliveryZone.upsert({
    where: { cityId_commune: { cityId: city.id, commune: "Wangata" } },
    create: { ...zoneData, name: "Wangata (test)", centerLat: city.lat, centerLng: city.lng },
    update: zoneData,
  });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: {
      organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id,
      cityId: city.id, lat: city.lat, lng: city.lng, address: "3 avenue du Port",
    },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} robe`, priceCents: 1000, category: "test", status: "ACTIVE" },
  });
  const company = await prisma.courierCompany.create({ data: { legalName: `${tag} transport` } });
  const mkCourier = (user: User, name: string, companyId: string | null) =>
    prisma.courier.create({
      data: { name: `${name} ${tag}`, phone: "+243970000011", userId: user.id, companyId, zoneId: zone.id, isAvailable: true, lat: city.lat, lng: city.lng },
    });
  const same = await mkCourier(rider, "Jean", null);
  const other = await mkCourier(rider2, "Marie", company.id);

  /** Commande livrée il y a une heure par Jean. */
  async function delivered() {
    const now = new Date(Date.now() - 3_600_000);
    const order = await prisma.order.create({
      data: {
        buyerId: buyer.id, shopId: shop.id, productId: product.id,
        productCents: 1000, totalCents: 1000, amountCents: 1000,
        fulfillmentType: "DELIVERY", status: "DELIVERED", deliveryStage: "DELIVERED",
        courierId: same.id, courierPickedUpAt: now, escrowReleasedAt: now,
        deliveryCityId: city.id, deliveryCommune: "Wangata", deliveryAddress: "12 avenue Bolenge, Wangata",
        deliveryLat: city.lat + 0.02, deliveryLng: city.lng,
        pickupReceipt: {
          create: {
            code: `${tag}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase(),
            qrPayload: `${tag}-${Math.random()}`, scannedAt: now, redeemedAt: now,
          },
        },
      },
    });
    const res = await buyer.raw("POST", `/api/orders/${order.id}/issues`, { type: "DEFECT", description: "La couture est déchirée" });
    assert.equal(res.status, 201, res.data.error);
    return { orderId: order.id, issueId: res.data.issue.id as string };
  }
  type File = Awaited<ReturnType<typeof delivered>>;
  const at = (f: File) => `/api/orders/${f.orderId}/issues/${f.issueId}`;
  const act = (who: User, f: File, action: string) => who.raw("PATCH", at(f), { action });
  const run = (who: User, f: File, body?: unknown) => who.raw(body ? "POST" : "GET", `${at(f)}/run`, body);
  const offerOf = async (f: File) => (await run(buyer, f)).data.offer as { kind: string; cents: number; currency: string; courier: string; sameCourier: boolean };
  const pay = async (f: File) => {
    const offer = await offerOf(f);
    assert.ok(offer, "aucune course proposée");
    return run(buyer, f, { action: "pay", cents: offer.cents, currency: offer.currency });
  };
  const jobs = async (who: User) => (await who.raw("GET", "/api/courier/me")).data.runs as {
    id: string; picked: boolean; needsCode: boolean; gainCents: number; canRefuse: boolean; from: { client: boolean; phone: string | null }; to: { client: boolean };
  }[];
  const code = (who: User, missionId: string, value: string) => who.raw("POST", `/api/courier/missions/${missionId}`, { action: "code", code: value });
  const money = async (userId: string) => (await prisma.wallet.findUnique({ where: { userId } }))?.usdCents ?? 0;
  const setMoney = (cents: number) =>
    prisma.wallet.upsert({
      where: { userId: buyer.id },
      create: { userId: buyer.id, usdCents: cents, balanceCents: cents, buyerUsdCents: cents },
      update: { usdCents: cents, balanceCents: cents, buyerUsdCents: cents, vendorUsdCents: 0, courierUsdCents: 0 },
    });
  const treasury = async () => (await prisma.platformTreasury.findUnique({ where: { id: "chipshop" } }))?.usdCents ?? 0;
  const told = async (userId: string, eventType: string, contains: string, want = 1) => {
    const read = () => prisma.notificationJob.count({ where: { userId, eventType, dedupeKey: { contains } } });
    for (let i = 0; i < 25 && (await read()) < want; i += 1) await new Promise((done) => setTimeout(done, 200));
    return read();
  };
  const missionOf = (id: string) => prisma.deliveryMission.findUniqueOrThrow({ where: { id } });

  const f = await delivered();
  let price = 0;
  let id = "";

  await step("pas de retour libre : rien à payer avant l'accord de la boutique", async () => {
    const state = await run(buyer, f);
    assert.equal(state.status, 200, state.data.error);
    assert.equal(state.data.offer, null);
    assert.equal((await run(buyer, f, { action: "pay", cents: 300, currency: "USD" })).status, 409);
    assert.equal((await run(stranger, f)).status, 404);
    assert.equal((await run(rider, f)).status, 404);
  });

  await step("retour accepté : le client voit le prix et le même livreur ; la boutique ne voit aucun prix", async () => {
    assert.equal((await act(seller, f, "authorize_return")).status, 200);
    const offer = await offerOf(f);
    assert.equal(offer.kind, "ISSUE_BACK");
    assert.equal(offer.courier, "Jean");
    assert.equal(offer.sameCourier, true);
    assert.ok(offer.cents >= 200, `prix ${offer.cents}`);
    price = offer.cents;
    const shopSide = await run(seller, f);
    assert.ok(!JSON.stringify(shopSide.data).includes(`${price}`), JSON.stringify(shopSide.data));
    assert.equal((await run(seller, f, { action: "pay", cents: price, currency: "USD" })).status, 403);
  });

  await step("prix périmé ou solde insuffisant : rien n'est débité ni créé", async () => {
    await setMoney(10);
    assert.equal((await run(buyer, f, { action: "pay", cents: price - 1, currency: "USD" })).data.code, "PRICE_CHANGED");
    const poor = await pay(f);
    assert.equal(poor.status, 402);
    assert.equal(poor.data.code, "INSUFFICIENT_FUNDS");
    assert.equal(await money(buyer.id), 10);
    assert.equal(await prisma.deliveryMission.count({ where: { id: { startsWith: `run_${f.issueId}` } } }), 0);
  });

  await step("trois appuis sur « Payer » : un seul débit, une seule course, livreur et boutique prévenus", async () => {
    await setMoney(10_000);
    const answers = await Promise.all([1, 2, 3].map(() => run(buyer, f, { action: "pay", cents: price, currency: "USD" })));
    assert.deepEqual(answers.map((res) => res.status), [200, 200, 200], JSON.stringify(answers.map((res) => res.data)));
    assert.equal(await money(buyer.id), 10_000 - price);
    const rows = await prisma.deliveryMission.findMany({ where: { id: { startsWith: `run_${f.issueId}` } } });
    assert.equal(rows.length, 1);
    id = rows[0]!.id;
    assert.equal(rows[0]!.courierId, same.id);
    assert.equal(await told(rider.id, "COURIER_RUN_NEW", id), 1);
    assert.equal(await told(seller.id, "SHOP_RUN_BACK_PAID", id), 1);
  });

  await step("chacun voit seulement ce qui le concerne", async () => {
    const mine = (await run(buyer, f)).data.run;
    assert.match(mine.code, /^[0-9A-Z]{6}$/);
    assert.equal(mine.feeCents, price);
    const theirs = (await run(seller, f)).data.run;
    assert.equal(theirs.code, null, "la boutique n'a pas le code du client");
    assert.equal("feeCents" in theirs, false);
    const job = (await jobs(rider)).find((row) => row.id === id)!;
    assert.equal(job.from.client, true);
    assert.ok(job.from.phone, "le livreur peut appeler le client");
    assert.ok(job.gainCents > 0 && job.gainCents < price);
    assert.ok(!JSON.stringify(job).includes(mine.code), "le livreur ne reçoit pas le code");
    assert.deepEqual(await jobs(rider2), []);
  });

  await step("la boutique ne peut pas confirmer un article encore chez le client", async () => {
    const res = await act(seller, f, "confirm_return");
    assert.equal(res.status, 409);
    assert.equal(res.data.code, "RUN_NOT_STARTED");
  });

  await step("code : faux, autre livreur, puis bon ; plus d'annulation ensuite", async () => {
    const good = (await run(buyer, f)).data.run.code as string;
    assert.equal((await code(rider, id, "ZZZZZZ")).status, 400);
    assert.equal((await code(rider2, id, good)).status, 404);
    const ok = await code(rider, id, ` ${good.slice(0, 3)} ${good.slice(3).toLowerCase()} `);
    assert.equal(ok.status, 200, ok.data.error);
    assert.equal(ok.data.step, "PICKED");
    assert.equal((await code(rider, id, good)).status, 409);
    assert.equal((await run(buyer, f, { action: "cancel" })).status, 409);
    assert.equal((await rider.raw("POST", `/api/courier/missions/${id}`, { action: "refuse" })).status, 409);
    assert.equal((await act(seller, f, "reject")).status, 409, "pas de clôture, l'article est en route");
    assert.equal(await prisma.orderIssue.count({ where: { id: f.issueId, status: "SELLER_REPLIED" } }), 1);
  });

  await step("la boutique a l'article : la course est versée une fois, au centime près", async () => {
    const [before, bank] = [await money(rider.id), await treasury()];
    const answers = await Promise.all([1, 2].map(() => act(seller, f, "confirm_return")));
    assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
    const net = (await money(rider.id)) - before;
    assert.ok(net > 0);
    assert.equal(net + (await treasury()) - bank, price, "livreur + Kuetu Shop = prix payé");
    assert.ok((await missionOf(id)).releasedAt);
    assert.equal((await run(buyer, f)).data.returnState, "RECEIVED");
    assert.deepEqual(await jobs(rider), []);
  });

  await step("la boutique propose de livrer à nouveau : le client reçoit le prix", async () => {
    assert.equal((await run(buyer, f, { action: "offer" })).status, 403);
    const res = await run(seller, f, { action: "offer" });
    assert.equal(res.status, 200, res.data.error);
    assert.equal((await run(seller, f, { action: "offer" })).status, 409);
    assert.equal(await told(buyer.id, "BUYER_RUN_OFFERED", f.issueId), 1);
    const notice = await prisma.notificationJob.findFirstOrThrow({ where: { userId: buyer.id, eventType: "BUYER_RUN_OFFERED", dedupeKey: { contains: f.issueId } } });
    assert.match(notice.body, /\d/, notice.body);
    assert.equal((await offerOf(f)).kind, "ISSUE_AGAIN");
  });

  await step("le livreur refuse : un autre prend la course, au même prix", async () => {
    const paid = await pay(f);
    assert.equal(paid.status, 200, paid.data.error);
    id = paid.data.run.id;
    const fee = (await missionOf(id)).feeCents;
    const res = await rider.raw("POST", `/api/courier/missions/${id}`, { action: "refuse" });
    assert.equal(res.status, 200, res.data.error);
    assert.equal(res.data.reassigned, true);
    const mission = await missionOf(id);
    assert.equal(mission.courierId, other.id);
    assert.equal(mission.feeCents, fee);
    assert.equal(await told(rider2.id, "COURIER_RUN_NEW", id), 1);
    assert.equal((await rider2.raw("POST", `/api/courier/missions/${id}`, { action: "accept" })).status, 200);
  });

  await step("départ avec le code de la boutique, arrivée avec celui du client ; société payée", async () => {
    assert.equal((await run(buyer, f)).data.run.code, null, "pas de code client avant le départ");
    const shopCode = (await run(seller, f)).data.run.code as string;
    assert.equal((await code(rider2, id, shopCode)).data.step, "PICKED");
    assert.equal(await told(buyer.id, "BUYER_RUN_ON_THE_WAY", id), 1);
    const mine = (await run(buyer, f)).data.run.code as string;
    assert.notEqual(mine, shopCode);
    const bank = await treasury();
    const done = await code(rider2, id, mine);
    assert.equal(done.data.step, "DELIVERED", done.data.error);
    const mission = await missionOf(id);
    const entry = await prisma.courierCompanyEntry.findFirstOrThrow({ where: { companyId: company.id }, orderBy: { createdAt: "desc" } });
    assert.equal(entry.orderId, null);
    assert.equal(entry.amountCents + (await treasury()) - bank, mission.feeCents);
    const state = (await run(buyer, f)).data;
    assert.equal(state.returnState, "NONE");
    assert.equal(state.redeliver, false);
    assert.equal(state.run.status, "COMPLETED");
    assert.equal(await told(seller.id, "SHOP_RUN_DELIVERED", id), 1);
  });

  await step("second retour : nouvelle alerte ; annulation avant le départ, tout est rendu", async () => {
    assert.equal((await act(seller, f, "authorize_return")).status, 200);
    assert.equal(await told(buyer.id, "BUYER_ITEM_RETURN_AUTHORIZED", f.issueId, 2), 2);
    const before = await money(buyer.id);
    const paid = await pay(f);
    assert.equal(paid.status, 200, paid.data.error);
    assert.ok((await money(buyer.id)) < before);
    const answers = await Promise.all([1, 2].map(() => run(buyer, f, { action: "cancel" })));
    assert.ok(answers.some((res) => res.status === 200));
    assert.equal(await money(buyer.id), before);
    assert.equal(await told(rider.id, "COURIER_JOB_CANCELLED", paid.data.run.id), 1);
    assert.equal((await offerOf(f)).kind, "ISSUE_BACK", "le client peut encore choisir");
  });

  await step("la boutique refuse finalement : la course payée est rendue", async () => {
    const before = await money(buyer.id);
    const paid = await pay(f);
    const res = await act(seller, f, "reject");
    assert.equal(res.status, 200, res.data.error);
    assert.equal(await money(buyer.id), before);
    assert.ok((await missionOf(paid.data.run.id)).refundedAt);
    assert.equal((await run(buyer, f, { action: "pay", cents: price, currency: "USD" })).status, 409, "dossier clos");
  });

  await step("personne de libre : rien n'est débité ; sans livreur après paiement, la relance en trouve un", async () => {
    const g = await delivered();
    assert.equal((await act(seller, g, "authorize_return")).status, 200);
    await prisma.courier.updateMany({ where: { id: { in: [same.id, other.id] } }, data: { isAvailable: false } });
    const state = (await run(buyer, g)).data;
    assert.equal(state.offer, null);
    assert.match(state.unavailable, /livreur/);
    await prisma.courier.update({ where: { id: same.id }, data: { isAvailable: true } });
    const paid = await pay(g);
    assert.equal(paid.status, 200, paid.data.error);
    const refused = await rider.raw("POST", `/api/courier/missions/${paid.data.run.id}`, { action: "refuse" });
    assert.equal(refused.data.reassigned, false);
    assert.equal((await run(buyer, g)).data.run.status, "WAITING");
    await prisma.courier.updateMany({ where: { id: { in: [same.id, other.id] } }, data: { isAvailable: true } });
    await runCourierRetryJob();
    assert.equal((await missionOf(paid.data.run.id)).courierId, other.id, "jamais celui qui a refusé");

    // L'équipe voit la course, la confie, puis l'annule même en route (article perdu).
    const list = (await admin.raw("GET", "/api/missions")).data.missions as { id: string; kind: string; parcels: { pickedUp: boolean }[] }[];
    assert.equal(list.find((row) => row.id === paid.data.run.id)?.kind, "ISSUE_BACK");
    const moved = await admin.raw("POST", `/api/missions/${paid.data.run.id}`, { action: "assign", courierId: same.id, reason: "Plus proche" });
    assert.equal(moved.status, 200, moved.data.error);
    assert.equal(await told(rider2.id, "COURIER_JOB_REASSIGNED", paid.data.run.id), 1);
    const before = await money(buyer.id);
    const good = (await run(buyer, g)).data.run.code as string;
    assert.equal((await code(rider, paid.data.run.id, good)).data.step, "PICKED");
    const cancelled = await admin.raw("POST", `/api/missions/${paid.data.run.id}`, { action: "cancel" });
    assert.equal(cancelled.status, 200, cancelled.data.error);
    assert.equal(await money(buyer.id), before + (await missionOf(paid.data.run.id)).feeCents);
  });

  await prisma.courier.updateMany({ where: { id: { in: [same.id, other.id] } }, data: { isAvailable: false } });
  await prisma.member.deleteMany({ where: { userId: admin.id, organizationId: system.id } });
  await prisma.product.update({ where: { id: product.id }, data: { status: "HIDDEN" } });
  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
