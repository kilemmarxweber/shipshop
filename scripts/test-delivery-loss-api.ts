/**
 * Colis perdu : débit ou facture de la société, rachat ou remboursement.
 * Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-delivery-loss-api.ts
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
  const { runLossJob } = await import("../src/lib/delivery/loss");
  const { releaseEscrowToSeller, cancelOrder } = await import("../src/lib/checkout");
  const tag = `los-${Date.now().toString(36)}`;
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

  console.log(`Colis perdu — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const buyer = await mkUser("buyer");
  const boss = await mkUser("boss");
  const riderA = await mkUser("ra");
  const riderB = await mkUser("rb");
  const admin = await mkUser("admin");
  const stranger = await mkUser("x");

  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: admin.id, organizationId: system.id, role: "admin" } });

  const city = await prisma.city.findFirstOrThrow();
  async function mkShop(name: string) {
    const owner = await mkUser(name);
    const org = await prisma.organization.create({ data: { name: `${tag}-${name}`, slug: `${tag}-${name}` } });
    await prisma.member.create({ data: { userId: owner.id, organizationId: org.id, role: "owner" } });
    const shop = await prisma.shop.create({
      data: {
        organizationId: org.id,
        name: `${tag} ${name}`,
        slug: `${tag}-${name}`,
        ownerUserId: owner.id,
        cityId: city.id,
        lat: -4.32,
        lng: 15.31,
      },
    });
    return { owner, shop };
  }
  const first = await mkShop("s1");
  const second = await mkShop("s2");

  const companyA = await prisma.courierCompany.create({ data: { legalName: `${tag} A` } });
  const companyB = await prisma.courierCompany.create({ data: { legalName: `${tag} B` } });
  await prisma.courierCompanyMember.create({ data: { companyId: companyA.id, userId: boss.id, role: "owner" } });
  const [courierA, courierB] = await Promise.all(
    [
      { user: riderA, company: companyA, phone: "+243970000021" },
      { user: riderB, company: companyB, phone: "+243970000022" },
    ].map(({ user, company, phone }) =>
      prisma.courier.create({
        data: { name: `${tag} rider`, phone, userId: user.id, companyId: company.id, isAvailable: true, lat: -4.32, lng: 15.31 },
      }),
    ),
  );

  const mkProduct = (shopId: string, title: string, priceCents: number, quantity: number) =>
    prisma.product.create({ data: { shopId, title, priceCents, quantity, category: "test", status: quantity ? "ACTIVE" : "SOLD" } });

  /** Commande payée (1000 + 500 de livraison), colis chez le livreur A. */
  async function newRun(productId: string) {
    return prisma.order.create({
      data: {
        buyerId: buyer.id,
        shopId: first.shop.id,
        productId,
        productCents: 1000,
        shippingCents: 500,
        totalCents: 1500,
        amountCents: 1500,
        fulfillmentType: "DELIVERY",
        courierId: courierA!.id,
        deliveryCompanyId: companyA.id,
        courierPickedUpAt: new Date(),
        status: "OUT_FOR_DELIVERY",
        deliveryStage: "IN_TRANSIT",
        deliveryLat: -4.33,
        deliveryLng: 15.32,
        deliveryCommune: "Gombe",
        contactPhone: "+243999999999",
      },
    });
  }

  const losses = `/api/partners/${companyA.id}/losses`;
  const declare = (orderId: string, who = boss) => who.raw("POST", losses, { orderId, type: "LOST", note: "Colis égaré" });
  const later = () => new Date(Date.now() + 25 * 3_600_000);
  const claimOf = (orderId: string) => prisma.lossClaim.findUniqueOrThrow({ where: { orderId }, include: { replacementOrder: true } });
  const balance = async (companyId: string) =>
    (await prisma.courierCompanyEntry.aggregate({ where: { companyId, currency: "USD" }, _sum: { amountCents: true } }))._sum.amountCents ?? 0;
  const fund = (cents: number) =>
    prisma.courierCompanyEntry.create({ data: { companyId: companyA.id, kind: "DELIVERY", amountCents: cents, currency: "USD" } });
  const wallet = async (userId: string) => (await prisma.wallet.findUnique({ where: { userId } }))?.usdCents ?? 0;
  const feeOf = async (orderId: string, kind: "SALE" | "SHIPPING") =>
    (await prisma.platformFee.findUnique({ where: { orderId_kind: { orderId, kind } } }))?.amountCents ?? 0;

  /** Alertes d'un type reçues par cette personne pour cet article, une fois les envois finis. */
  const told = async (userId: string, eventType: string, title: string, want = 1) => {
    const read = () => prisma.notificationJob.count({ where: { userId, eventType, body: { contains: title } } });
    for (let i = 0; i < 25 && (await read()) < want; i += 1) await new Promise((done) => setTimeout(done, 200));
    return read();
  };

  type Loss = { type: string; state: string; replacementOrderId: string | null; paid?: boolean };
  /** Ce que lisent le client (commande et suivi) et la boutique (liste). */
  const lossSeen = async (orderId: string) => {
    const [order, tracking, sales] = await Promise.all([
      buyer.raw("GET", `/api/orders/${orderId}`),
      buyer.raw("GET", `/api/orders/${orderId}/tracking`),
      first.owner.raw("GET", `/api/orders?shopId=${first.shop.id}`),
    ]);
    assert.equal(order.status, 200);
    assert.equal(tracking.status, 200);
    const client = order.data.order.loss as Loss | null;
    assert.deepEqual(tracking.data.tracking.loss, client, "commande et suivi différents");
    // Le client ne lit ni le montant, ni la société, ni le règlement à la boutique.
    if (client) assert.deepEqual(Object.keys(client).sort(), ["replacementOrderId", "state", "type"]);
    const sale = (sales.data.orders as { id: string; loss: Loss | null }[]).find((row) => row.id === orderId);
    assert.ok(sale, "vente absente de la liste de la boutique");
    return { client, shop: sale.loss };
  };

  const item = await mkProduct(first.shop.id, `${tag} montre`, 1000, 3);
  const run1 = await newRun(item.id);

  await step("seule la société déclare la perte", async () => {
    assert.equal((await declare(run1.id, stranger)).status, 403);
    assert.equal((await declare(run1.id, admin)).status, 403);
    const list = await boss.raw("GET", losses);
    assert.ok(list.data.orders.some((o: { id: string }) => o.id === run1.id), "colis déclarable absent");
    assert.deepEqual(await lossSeen(run1.id), { client: null, shop: null }, "perte affichée avant la déclaration");
    assert.equal((await declare(run1.id)).status, 200);
    assert.deepEqual(await lossSeen(run1.id), {
      client: { type: "LOST", state: "OPEN", replacementOrderId: null },
      shop: { type: "LOST", state: "OPEN", replacementOrderId: null, paid: false },
    });
    assert.equal((await declare(run1.id)).status, 409, "deux déclarations");
    assert.equal(await told(buyer.id, "BUYER_LOSS_DECLARED", item.title), 1, "client");
    assert.equal(await told(first.owner.id, "SHOP_LOSS_DECLARED", item.title), 1, "boutique");
    const { id } = await claimOf(run1.id);
    for (const [who, key] of [
      [admin.id, `loss-admin:${id}`],
      [boss.id, `loss-declared:${id}`],
    ]) {
      const count = await prisma.notificationJob.count({ where: { userId: who, dedupeKey: { startsWith: key! } } });
      assert.equal(count, 1, key);
    }
  });

  await step("colis déclaré : l'acheteur et le livreur ne peuvent plus agir", async () => {
    await assert.rejects(prisma.$transaction((tx) => cancelOrder(tx, buyer.id, run1.id)), /perdu/);
    const act = await riderA.raw("POST", `/api/courier/jobs/${run1.id}/stage`, { action: "return" });
    assert.equal(act.status, 409, `action livreur : ${act.status} ${act.data.error}`);
    assert.match(String(act.data.error), /perdu/);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: run1.id } })).status, "FAILED");
  });

  await step("rien n'est débité avant 24 h ; l'argent dû n'est pas retirable", async () => {
    await runLossJob();
    assert.equal((await claimOf(run1.id)).status, "NOTIFIED");
    await fund(1200);
    const out = await boss.raw("POST", `/api/partners/${companyA.id}/withdraw`, {
      amountCents: 1000, currency: "USD", provider: "MPESA", phone: "+243999999999", idempotencyKey: `${tag}-withdraw-1`,
    });
    assert.ok(out.status >= 400, `retrait accepté : ${out.status} ${JSON.stringify(out.data)}`);
    assert.equal(await balance(companyA.id), 1200);
    await fund(-1200);
  });

  await step("portefeuille vide : facture ; puis débit dès que le solde suffit", async () => {
    await runLossJob(later());
    let claim = await claimOf(run1.id);
    assert.equal(claim.status, "INVOICED");
    assert.ok(claim.invoiceNumber);
    assert.equal(claim.replacementOrderId, null);
    assert.equal(await wallet(first.owner.id), 0, "boutique payée avant la société");
    await fund(2000);
    await runLossJob(later());
    claim = await claimOf(run1.id);
    assert.equal(claim.status, "REPLACED");
    assert.equal(claim.paidBy, "WALLET");
    assert.equal(await balance(companyA.id), 1000);
    const next = { type: "LOST", state: "REPLACED", replacementOrderId: claim.replacementOrderId };
    assert.deepEqual(await lossSeen(run1.id), { client: next, shop: { ...next, paid: true } });
  });

  await step("boutique payée pour le colis perdu (commission prise), même article renvoyé", async () => {
    const claim = await claimOf(run1.id);
    const next = claim.replacementOrder!;
    assert.equal(next.shopId, first.shop.id);
    assert.equal(next.productCents, 1000);
    assert.equal(next.shippingCents, 500);
    assert.equal(next.courierId, courierA!.id);
    assert.equal(await wallet(first.owner.id), 1000 - (await feeOf(run1.id, "SALE")));
    assert.ok((await feeOf(run1.id, "SALE")) > 0, "commission Kwetu Shop absente");
    assert.equal(await feeOf(run1.id, "SHIPPING"), 0);
    assert.equal(await balance(companyA.id), 1000, "frais de livraison versés deux fois");
    assert.equal(await wallet(buyer.id), 0);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: item.id } })).quantity, 2);
    await runLossJob(later());
    assert.equal(await balance(companyA.id), 1000, "débité deux fois");
    assert.equal(await told(first.owner.id, "SELLER_LOSS_SETTLED", item.title), 1, "boutique payée");
    assert.equal(await told(first.owner.id, "ORDER_NEW", item.title), 1, "remplacement à préparer");
    assert.equal(await told(buyer.id, "BUYER_LOSS_REPLACED", item.title), 1, "client");
    assert.equal(await told(buyer.id, "BUYER_LOSS_REFUNDED", item.title, 0), 0);
    await assert.rejects(prisma.$transaction((tx) => cancelOrder(tx, buyer.id, next.id)), /perdu/);
  });

  await step("la société cède le remplacement : l'autre société touche la livraison", async () => {
    const claim = await claimOf(run1.id);
    const res = await boss.raw("POST", `${losses}/${claim.id}`, { action: "cede", companyId: companyB.id });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const next = (await claimOf(run1.id)).replacementOrder!;
    assert.equal(next.courierId, courierB!.id);
    assert.equal(next.deliveryCompanyId, companyB.id);
    assert.equal(await told(riderA.id, "COURIER_JOB_REASSIGNED", item.title), 1, "ancien livreur");
    const before = await balance(companyA.id);
    await prisma.$transaction((tx) => releaseEscrowToSeller(tx, next.id));
    assert.equal(await balance(companyB.id), 500 - (await feeOf(next.id, "SHIPPING")));
    assert.equal(await balance(companyA.id), before);
  });

  await step("prix changé depuis : racheté au prix de la commande initiale", async () => {
    const lamp = await mkProduct(first.shop.id, `${tag} lampe`, 1000, 3);
    const run = await newRun(lamp.id);
    await prisma.product.update({ where: { id: lamp.id }, data: { priceCents: 1700 } });
    assert.equal((await declare(run.id)).status, 200);
    assert.equal((await claimOf(run.id)).amountCents, 1000, "montant annoncé à la société");
    await fund(1000);
    const before = await balance(companyA.id);
    await runLossJob(later());
    const claim = await claimOf(run.id);
    assert.equal(claim.status, "REPLACED");
    assert.equal(claim.replacementOrder!.shopId, first.shop.id);
    assert.equal(claim.replacementOrder!.productCents, 1000);
    assert.equal(claim.replacementOrder!.totalCents, 1500);
    assert.equal(await balance(companyA.id), before - 1000);
  });

  await step("plus de stock : une autre boutique, jamais plus chère que la commande", async () => {
    const gone = await mkProduct(first.shop.id, `${tag} sac`, 1000, 0);
    const dear = await mkProduct(second.shop.id, `${tag}  SAC`, 1300, 1);
    const fair = await mkProduct(second.shop.id, `${tag}  Sac`, 900, 1);
    await mkProduct(second.shop.id, `${tag} autre chose`, 100, 5);
    const run = await newRun(gone.id);
    assert.equal((await declare(run.id)).status, 200);
    await fund(1000);
    const before = await balance(companyA.id);
    await runLossJob(later());
    const claim = await claimOf(run.id);
    assert.equal(claim.status, "REPLACED");
    assert.equal(claim.replacementOrder!.shopId, second.shop.id);
    assert.equal(claim.replacementOrder!.productId, fair.id);
    assert.equal(claim.replacementOrder!.productCents, 1000);
    assert.equal(await balance(companyA.id), before - 1000);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: dear.id } })).quantity, 1, "vendu à perte");
    const seen = await lossSeen(run.id);
    assert.equal(seen.client?.replacementOrderId, claim.replacementOrderId);
    assert.equal(seen.shop?.replacementOrderId, null, "commande d'une autre boutique montrée");
  });

  await step("introuvable partout : acheteur remboursé en entier, part course à la charge de la société", async () => {
    const gone = await mkProduct(first.shop.id, `${tag} unique`, 1000, 0);
    const run = await newRun(gone.id);
    assert.equal((await declare(run.id)).status, 200);
    await fund(5000);
    const [before, buyerBefore, sellerBefore] = [await balance(companyA.id), await wallet(buyer.id), await wallet(first.owner.id)];
    await runLossJob(later());
    const claim = await claimOf(run.id);
    assert.equal(claim.status, "REFUNDED");
    assert.equal(await wallet(buyer.id), buyerBefore + 1500);
    const runShare = await feeOf(run.id, "SHIPPING");
    assert.ok(runShare > 0, "part Kwetu Shop sur la course absente");
    assert.equal(await balance(companyA.id), before - 1000 - runShare);
    assert.equal(await wallet(first.owner.id), sellerBefore + 1000 - (await feeOf(run.id, "SALE")));
    await runLossJob(later());
    assert.equal(await wallet(buyer.id), buyerBefore + 1500, "remboursé deux fois");
    const none = { type: "LOST", state: "REFUNDED", replacementOrderId: null };
    assert.deepEqual(await lossSeen(run.id), { client: none, shop: { ...none, paid: true } });
  });

  await step("colis parti : la société ne peut pas proposer un autre livreur, même après un échec", async () => {
    const [ready, moving, failedRun] = await Promise.all([newRun(item.id), newRun(item.id), newRun(item.id)]);
    await prisma.order.update({
      where: { id: ready.id },
      data: { courierPickedUpAt: null, status: "ASSIGNED", deliveryStage: "ASSIGNED" },
    });
    await prisma.order.update({ where: { id: failedRun.id }, data: { deliveryStage: "DELIVERY_FAILED" } });
    const list = await boss.raw("GET", `/api/partners/${companyA.id}/deliveries?state=ongoing`);
    assert.equal(list.status, 200);
    const can = (id: string) =>
      (list.data.items as { id: string; canChangeCourier: boolean }[]).find((row) => row.id === id)?.canChangeCourier;
    assert.deepEqual([can(ready.id), can(moving.id), can(failedRun.id)], [true, false, false]);
  });

  await step("facture réglée hors application : confirmée par Kwetu Shop seulement", async () => {
    await prisma.courierCompanyEntry.create({
      data: { companyId: companyA.id, kind: "WITHDRAWAL", amountCents: -(await balance(companyA.id)), currency: "USD" },
    });
    const gone = await mkProduct(first.shop.id, `${tag} rare`, 1000, 0);
    const run = await newRun(gone.id);
    assert.equal((await declare(run.id)).status, 200);
    const buyerBefore = await wallet(buyer.id);
    await runLossJob(later());
    let claim = await claimOf(run.id);
    assert.equal(claim.status, "INVOICED");
    assert.equal(await wallet(buyer.id), buyerBefore + 1500, "l'acheteur n'attend pas la facture");
    assert.equal(await told(buyer.id, "BUYER_LOSS_REFUNDED", gone.title), 1, "prévenu dès le remboursement");
    assert.equal((await boss.raw("POST", `/api/admin/losses/${claim.id}`, { reference: "VIR-1" })).status, 403);
    assert.equal((await admin.raw("GET", "/api/admin/losses")).status, 200);
    const paid = await admin.raw("POST", `/api/admin/losses/${claim.id}`, { reference: "VIR-1" });
    assert.equal(paid.status, 200, JSON.stringify(paid.data));
    claim = await claimOf(run.id);
    assert.equal(claim.paidBy, "INVOICE");
    assert.equal(await balance(companyA.id), 0, "facture débitée deux fois");
    assert.equal(await wallet(buyer.id), buyerBefore + 1500);
    assert.equal(await told(first.owner.id, "SELLER_LOSS_SETTLED", gone.title), 1, "boutique payée");
    assert.equal(await told(buyer.id, "BUYER_LOSS_REFUNDED", gone.title), 1, "client prévenu deux fois");
  });

  await step("facture impayée après le délai : Kwetu Shop paie et suspend ; retour avec 50 % d'amende", async () => {
    const gone = await mkProduct(first.shop.id, `${tag} dernier`, 1000, 0);
    const run = await newRun(gone.id);
    assert.equal((await declare(run.id)).status, 200);
    await runLossJob(later());
    let claim = await claimOf(run.id);
    assert.equal(claim.status, "INVOICED");
    const early = await admin.raw("POST", `/api/admin/losses/${claim.id}`, { action: "advance" });
    assert.equal(early.status, 409, "payé avant le délai");
    await prisma.lossClaim.update({ where: { id: claim.id }, data: { invoicedAt: new Date(Date.now() - 8 * 86_400_000) } });
    assert.equal((await boss.raw("POST", `/api/admin/losses/${claim.id}`, { action: "advance" })).status, 403);
    const treasury = async () => (await prisma.platformTreasury.findUnique({ where: { id: "chipshop" } }))?.usdCents ?? 0;
    const before = await treasury();
    const sellerBefore = await wallet(first.owner.id);
    const paid = await admin.raw("POST", `/api/admin/losses/${claim.id}`, { action: "advance" });
    assert.equal(paid.status, 200, JSON.stringify(paid.data));
    claim = await claimOf(run.id);
    assert.equal(claim.paidBy, "PLATFORM");
    const share = await feeOf(run.id, "SHIPPING");
    const sale = await feeOf(run.id, "SALE");
    assert.equal(await treasury(), before - claim.amountCents + share + sale);
    assert.equal(await wallet(first.owner.id), sellerBefore + 1000 - sale);
    const company = async () => prisma.courierCompany.findUniqueOrThrow({ where: { id: companyA.id } });
    assert.ok((await company()).suspendedAt, "société non suspendue");
    const due = claim.amountCents + Math.round(claim.amountCents / 2);
    const view = await boss.raw("GET", losses);
    assert.equal(view.data.debts[0].totalCents, due);
    const activate = await admin.raw("POST", `/api/partners/${companyA.id}`, { action: "reactivate" });
    assert.equal(activate.status, 409, `réactivée sans payer : ${activate.status} ${activate.data.error}`);
    assert.match(String(activate.data.error), /rembourser/);
    assert.equal((await admin.raw("POST", `/api/admin/losses/companies/${companyA.id}`, {})).status, 409, "portefeuille vide accepté");
    await fund(due);
    const out = await boss.raw("POST", `/api/partners/${companyA.id}/withdraw`, {
      amountCents: 500, currency: "USD", provider: "MPESA", phone: "+243999999999", idempotencyKey: `${tag}-withdraw-2`,
    });
    assert.ok(out.status >= 400, "argent dû retiré");
    const mid = await treasury();
    const back = await admin.raw("POST", `/api/admin/losses/companies/${companyA.id}`, {});
    assert.equal(back.status, 200, JSON.stringify(back.data));
    assert.equal(await balance(companyA.id), 0);
    assert.equal(await treasury(), mid + due);
    assert.equal((await company()).suspendedAt, null);
    assert.equal((await company()).isActive, true);
    assert.equal((await admin.raw("POST", `/api/admin/losses/companies/${companyA.id}`, {})).status, 409, "payé deux fois");
  });

  // Les données de test ne doivent pas gêner les autres scénarios.
  await prisma.courier.updateMany({ where: { id: { in: [courierA!.id, courierB!.id] } }, data: { isAvailable: false } });
  await prisma.product.updateMany({ where: { shopId: { in: [first.shop.id, second.shop.id] } }, data: { status: "HIDDEN" } });
  await prisma.member.deleteMany({ where: { userId: admin.id, organizationId: system.id } });
  await prisma.$disconnect();
  console.log(failed ? `${failed} échec(s)` : "Tout passe");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
