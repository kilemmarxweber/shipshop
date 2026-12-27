/**
 * Taux changé par l'équipe : une commande déjà passée garde celui de son jour,
 * pour le vendeur comme pour le livreur. Base de TEST et serveur lancé sur
 * cette base. À lancer seul : les réglages changent pour toute la base (remis à la fin).
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-fee-rates-api.ts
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

const LOG = { requestId: "platform-fee-settings" };

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const { ensurePlatformFeeSettings } = await import("../src/lib/platform-fees");
  const tag = `rate-${Date.now().toString(36)}`;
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
      body: JSON.stringify({ name: `${role} ${tag}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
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

  console.log(`Taux du jour de la commande — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const [seller, buyer, rider, owner] = await Promise.all(["seller", "buyer", "rider", "owner"].map(mkUser));
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: owner.id, organizationId: system.id, role: "owner" } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} robe`, priceCents: 1000, category: "test", status: "ACTIVE" },
  });
  const courier = await prisma.courier.create({
    data: { name: `Jean ${tag}`, phone: "+243970000012", userId: rider.id, isAvailable: false, lat: -4.32, lng: 15.31 },
  });

  const start = await ensurePlatformFeeSettings();
  const change = (saleFeeBpsDefault: number, shippingFeeBps: number) =>
    owner.raw("PATCH", "/api/admin/fee-settings", { saleFeeBpsDefault, shippingFeeBps });
  const logs = () => prisma.paymentAudit.count({ where: LOG });

  /** Commande livrée par Jean, à confirmer par le client. Article 10 $, transport 10 $. */
  const order = async (data: { purchaseType?: "SHIPDEAL"; paidAt?: Date } = {}) => {
    const row = await prisma.order.create({
      data: {
        buyerId: buyer.id, shopId: shop.id, productId: product.id,
        productCents: 1000, shippingCents: 1000, totalCents: 2000, amountCents: 2000,
        fulfillmentType: "DELIVERY", status: "AWAITING_CONFIRM", deliveryStage: "DELIVERED",
        courierId: courier.id, courierPickedUpAt: new Date(), paidAt: new Date(), ...data,
        pickupReceipt: {
          create: { code: `${tag}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase(), qrPayload: `${tag}-${Math.random()}`, scannedAt: new Date() },
        },
      },
    });
    return row.id;
  };
  /** Ce que la boutique lit avant la remise, puis ce que chacun reçoit vraiment. */
  const shown = async (id: string) =>
    (await seller.raw("GET", `/api/orders/${id}`)).data.order?.settlement ?? null;
  const paid = async (id: string) => {
    const res = await buyer.raw("POST", `/api/orders/${id}/confirm-receipt`);
    assert.equal(res.status, 200, res.data.error);
    assert.ok(!/saleFee|feeBps|commission/i.test(JSON.stringify(res.data)), "commission montrée au client");
    const row = await prisma.order.findUniqueOrThrow({ where: { id } });
    const fees = await prisma.platformFee.findMany({ where: { orderId: id }, orderBy: { kind: "asc" } });
    const of = (kind: string) => fees.find((fee) => fee.kind === kind);
    return {
      sale: row.saleFeeCents, saleBps: row.saleFeeBps, shipping: row.shippingFeeCents,
      seller: of("SALE")?.partnerShareCents, courier: of("SHIPPING")?.partnerShareCents,
    };
  };

  try {
    assert.equal((await change(500, 1000)).status, 200);
    const [before, preorder] = [await order(), new Date()];

    await step("client ou vendeur : pas de changement de taux", async () => {
      const count = await logs();
      for (const who of [buyer, seller]) {
        assert.equal((await who.raw("PATCH", "/api/admin/fee-settings", { saleFeeBpsDefault: 0 })).status, 403);
      }
      assert.equal(await logs(), count);
    });

    await step("mêmes taux enregistrés : rien ne change, ni la date des textes publics", async () => {
      const [count, { updatedAt }] = [await logs(), await ensurePlatformFeeSettings()];
      assert.equal((await change(500, 1000)).status, 200);
      assert.equal(await logs(), count);
      assert.deepEqual((await ensurePlatformFeeSettings()).updatedAt, updatedAt);
    });

    await step("taux changés : la commande déjà passée garde 5 % et 10 %", async () => {
      assert.equal((await change(800, 2000)).status, 200);
      const settlement = await shown(before);
      assert.deepEqual([settlement?.feeBps, settlement?.commissionCents, settlement?.netCents], [500, 50, 950]);
      assert.deepEqual(await paid(before), { sale: 50, saleBps: 500, shipping: 100, seller: 950, courier: 900 });
    });

    await step("commande passée après : 8 % et 20 %", async () => {
      const after = await order();
      assert.equal((await shown(after))?.commissionCents, 80);
      assert.deepEqual(await paid(after), { sale: 80, saleBps: 800, shipping: 200, seller: 920, courier: 800 });
    });

    await step("deux changements de suite : chaque commande garde celui de son jour", async () => {
      const middle = await order();
      assert.equal((await change(300, 500)).status, 200);
      const last = await order();
      assert.equal((await change(1000, 1500)).status, 200);
      assert.deepEqual([(await paid(middle)).sale, (await paid(last)).sale], [80, 30]);
      const rows = await prisma.platformFee.findMany({ where: { orderId: { in: [middle, last] }, kind: "SHIPPING" }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(rows.map((row) => row.amountCents), [200, 50]);
    });

    await step("précommande : le taux du jour où elle a été payée", async () => {
      const id = await order({ purchaseType: "SHIPDEAL", paidAt: preorder });
      assert.equal((await paid(id)).sale, 50);
    });

    await step("gain affiché au livreur : le même que celui versé", async () => {
      const open = await order();
      await prisma.order.update({ where: { id: open }, data: { status: "OUT_FOR_DELIVERY", deliveryStage: "IN_TRANSIT" } });
      const gain = async () =>
        (await rider.raw("GET", "/api/courier/me")).data.jobs.find((job: { id: string }) => job.id === open)?.gainCents;
      assert.equal(await gain(), 850);
      assert.equal((await change(1000, 3000)).status, 200);
      assert.equal(await gain(), 850, "le gain a changé après la commande");
      await prisma.order.update({ where: { id: open }, data: { status: "AWAITING_CONFIRM" } });
      assert.equal((await paid(open)).courier, 850);
    });

    await step("deux enregistrements au même instant : les deux sont dans le journal", async () => {
      const [count, open] = [await logs(), await order()];
      const done = await Promise.all([change(400, 3000), change(600, 3000)]);
      assert.deepEqual(done.map((res) => res.status), [200, 200]);
      assert.equal(await logs(), count + 2);
      assert.equal((await paid(open)).sale, 100);
    });
  } finally {
    await prisma.platformFeeSettings.update({
      where: { id: "default" },
      data: { saleFeeBpsDefault: start.saleFeeBpsDefault, shippingFeeBps: start.shippingFeeBps },
    });
    await prisma.paymentAudit.deleteMany({ where: { ...LOG, actorUserId: owner.id } });
  }

  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
