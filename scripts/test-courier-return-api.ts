/**
 * Un colis collecté ne revient pas sans la boutique : le livreur demande, la
 * boutique autorise, puis confirme qu'elle a le colis. Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-courier-return-api.ts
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
  const tag = `ret-${Date.now().toString(36)}`;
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

  async function mkUser(role: string) {
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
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

  console.log(`Retour de colis — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const seller = await mkUser("seller");
  const buyer = await mkUser("buyer");
  const rider = await mkUser("courier");
  const admin = await mkUser("admin");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: admin.id, organizationId: system.id, role: "admin" } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} colis`, priceCents: 1000, category: "test", status: "ACTIVE" },
  });
  const courier = await prisma.courier.create({
    data: { name: `${tag} livreur`, phone: "+243970000009", userId: rider.id, shopId: shop.id, isAvailable: true, lat: -4.32, lng: 15.31 },
  });
  const order = await prisma.order.create({
    data: {
      buyerId: buyer.id,
      shopId: shop.id,
      productId: product.id,
      productCents: 1000,
      totalCents: 1000,
      amountCents: 1000,
      fulfillmentType: "DELIVERY",
      courierId: courier.id,
      status: "ASSIGNED",
      deliveryStage: "ASSIGNED",
    },
  });
  const stage = (action: string, extra: Record<string, unknown> = {}) =>
    rider.raw("POST", `/api/courier/jobs/${order.id}/stage`, { action, ...extra });
  const confirm = (who: typeof seller) => who.raw("POST", `/api/orders/${order.id}/confirm-return`);
  const authorize = (who: typeof seller) => who.raw("POST", `/api/orders/${order.id}/authorize-return`);
  const reload = () => prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  /** Alertes d'un type reçues par cette personne pour cette commande, une fois les envois finis. */
  const told = async (userId: string, eventType: string, want = 1) => {
    const read = () => prisma.notificationJob.count({ where: { userId, eventType, body: { contains: product.title } } });
    for (let i = 0; i < 25 && (await read()) < want; i += 1) await new Promise((done) => setTimeout(done, 200));
    return read();
  };
  /** Ce que voit le livreur sur sa course. */
  const jobView = async () =>
    (
      (await rider.raw("GET", "/api/courier/me")).data.jobs as {
        id: string;
        returnAuthorized?: boolean;
        parcel: { ready: boolean; scannedAt: string | null };
      }[]
    ).find((job) => job.id === order.id);
  /** Titre de la commande dans la cloche du client. */
  const bell = async () =>
    ((await buyer.raw("GET", "/api/notices")).data.notices as { id: string; title: string }[]).find(
      (notice) => notice.id === `order-${order.id}`,
    )?.title;
  /** Ce que voit la boutique dans ses commandes. */
  const shopView = async () =>
    ((await seller.raw("GET", `/api/orders?scope=vendor&shopId=${shop.id}`)).data.orders as {
      id: string;
      returnAuthorized?: boolean;
    }[]).find((row) => row.id === order.id);

  await step("livreur à la boutique : elle est prévenue une seule fois", async () => {
    assert.equal((await stage("accept")).status, 200);
    const res = await stage("arrive_store");
    assert.equal(res.status, 200, res.data.error);
    await stage("arrive_store");
    assert.equal(await told(seller.id, "SHOP_COURIER_ARRIVED"), 1);
    assert.equal(await bell(), "Livreur vers la boutique");
    assert.equal((await jobView())?.parcel.scannedAt, null, "colis pas encore pris");
  });

  await step("colis abîmé signalé avec photo : client, boutique et équipe Kuetu Shop prévenus", async () => {
    const report = () =>
      rider.raw("POST", `/api/courier/jobs/${order.id}/incident`, {
        type: "PACKAGE_DAMAGED",
        note: "Carton ouvert",
        photoUrl: "/uploads/test-incident.jpg",
      });
    const res = await report();
    assert.equal(res.status, 200, res.data.error);
    assert.equal(await told(buyer.id, "BUYER_PARCEL_INCIDENT"), 1);
    assert.equal(await told(seller.id, "SHOP_DELIVERY_INCIDENT"), 1);
    assert.equal(await told(admin.id, "PLATFORM_PARCEL_INCIDENT"), 1);
    const incident = await prisma.deliveryIncident.findFirstOrThrow({ where: { orderId: order.id } });
    assert.equal(incident.photoUrl, "/uploads/test-incident.jpg");
  });

  await step("sans le colis, aucun retour possible", async () => {
    const failedRes = await stage("fail", { incidentType: "CUSTOMER_ABSENT" });
    assert.equal(failedRes.status, 200, failedRes.data.error);
    assert.equal((await stage("return")).status, 409);
    assert.equal((await confirm(seller)).status, 409);
    assert.equal((await authorize(seller)).status, 409);
  });

  await step("le livreur demande : la commande n'est pas « retournée »", async () => {
    await prisma.order.update({ where: { id: order.id }, data: { courierPickedUpAt: new Date() } });
    const res = await stage("return");
    assert.equal(res.status, 200, res.data.error);
    assert.equal(res.data.stage, "DELIVERY_FAILED");
    const row = await reload();
    assert.equal(row.deliveryStage, "DELIVERY_FAILED");
    assert.ok(row.returnDeclaredAt);
    assert.equal(row.returnedAt, null);
    assert.equal(row.courierId, courier.id, "le livreur reste responsable");
    assert.equal((await stage("return")).status, 200, "second appui sans effet");
    assert.equal((await reload()).returnedAt, null);
    assert.equal(await told(seller.id, "SHOP_RETURN_REQUESTED"), 1, "la boutique est prévenue une fois");
    const job = await jobView();
    assert.equal(job?.returnAuthorized, false);
    assert.ok(job?.parcel.scannedAt, "colis pris, mais « la boutique prépare le colis »");
    assert.equal((await shopView())?.returnAuthorized, false);
    assert.notEqual(await bell(), "En route", "livraison échouée annoncée en route");
  });

  await step("seule la boutique autorise ; un second appui ne change rien", async () => {
    assert.equal((await authorize(rider)).status, 403);
    assert.equal((await authorize(buyer)).status, 403);
    const res = await authorize(seller);
    assert.equal(res.status, 200, res.data.error);
    assert.equal((await authorize(seller)).status, 200);
    assert.equal(await told(rider.id, "COURIER_RETURN_AUTHORIZED"), 1, "le livreur est prévenu une fois");
    assert.equal(await told(buyer.id, "BUYER_RETURN_AUTHORIZED"), 1, "le client est prévenu une fois");
    const lines = await prisma.deliveryEvent.count({
      where: { orderId: order.id, meta: { path: ["action"], equals: "return_authorized" } },
    });
    assert.equal(lines, 1);
    assert.equal((await reload()).returnedAt, null, "autoriser n'est pas recevoir");
    assert.equal((await jobView())?.returnAuthorized, true);
    assert.equal((await shopView())?.returnAuthorized, true);
  });

  await step("ni le livreur ni l'acheteur ne peuvent confirmer", async () => {
    assert.equal((await confirm(rider)).status, 403);
    assert.equal((await confirm(buyer)).status, 403);
    assert.equal((await reload()).returnedAt, null);
  });

  await step("la boutique confirme : colis retourné, une seule fois", async () => {
    const res = await confirm(seller);
    assert.equal(res.status, 200, res.data.error);
    const row = await reload();
    assert.equal(row.deliveryStage, "RETURNED");
    assert.ok(row.returnedAt);
    assert.equal((await confirm(seller)).status, 409);
    assert.equal((await authorize(seller)).status, 409);
    assert.equal(await told(rider.id, "COURIER_RETURN_CONFIRMED"), 1, "le livreur sait qu'il n'est plus responsable");
  });

  await prisma.member.deleteMany({ where: { userId: admin.id, organizationId: system.id } });
  await prisma.courier.update({ where: { id: courier.id }, data: { isAvailable: false } });
  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
