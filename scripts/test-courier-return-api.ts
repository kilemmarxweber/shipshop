/**
 * Un colis collecté ne revient pas sans la boutique : le livreur annonce, la
 * boutique confirme. Base de TEST et serveur lancé sur cette base.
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
  const reload = () => prisma.order.findUniqueOrThrow({ where: { id: order.id } });

  await step("sans le colis, aucun retour possible", async () => {
    const failedRes = await stage("fail", { incidentType: "CUSTOMER_ABSENT" });
    assert.equal(failedRes.status, 200, failedRes.data.error);
    assert.equal((await stage("return")).status, 409);
    assert.equal((await confirm(seller)).status, 409);
  });

  await step("le livreur annonce : la commande n'est pas « retournée »", async () => {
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
  });

  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
