/**
 * Course non retirée après une heure : cession à un autre livreur.
 * Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-courier-cession-api.ts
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
  const tag = `ces-${Date.now().toString(36)}`;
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

  console.log(`Cession de course — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const { runCessionJob } = await import("../src/lib/delivery/cession");
  const seller = await mkUser("seller");
  const buyer = await mkUser("buyer");
  const a = await mkUser("a");
  const b = await mkUser("b");
  const c = await mkUser("c");
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id, lat: -4.32, lng: 15.31 },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} colis`, priceCents: 1000, category: "test", status: "ACTIVE" },
  });
  // Une société à part : les livreurs des autres passages ne sont pas proposés.
  const company = await prisma.courierCompany.create({ data: { legalName: `${tag} transport` } });
  const riders = new Map<string, typeof a>();
  const ids: string[] = [];
  for (const [i, user] of [a, b, c].entries()) {
    const row = await prisma.courier.create({
      data: {
        name: `${tag} L${i}`,
        phone: `+24397000001${i}`,
        userId: user.id,
        companyId: company.id,
        isAvailable: true,
        lat: -4.32 + i * 0.001,
        lng: 15.31,
      },
    });
    riders.set(row.id, user);
    ids.push(row.id);
  }
  const holder = ids[0]!;

  async function newRun() {
    const mission = await prisma.deliveryMission.create({
      data: {
        buyerId: buyer.id,
        courierId: holder,
        stops: [{ shopId: shop.id, name: shop.name, lat: -4.32, lng: 15.31 }],
        feeCents: 500,
        assignments: { create: { courierId: holder, courierName: `${tag} L0` } },
      },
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
        courierId: holder,
        deliveryCompanyId: company.id,
        missionId: mission.id,
        status: "ASSIGNED",
        deliveryStage: "ASSIGNED",
        deliveryLat: -4.33,
        deliveryLng: 15.32,
        deliveryCommune: "Gombe",
        contactPhone: "+243999999999",
      },
    });
    return { mission, order };
  }
  const late = (missionId: string) =>
    prisma.missionAssignment.updateMany({
      where: { missionId, endedAt: null },
      data: { startedAt: new Date(Date.now() - 61 * 60_000) },
    });
  const cede = (who: typeof a, missionId: string) => who.raw("POST", `/api/courier/missions/${missionId}`, { action: "cede" });
  const answer = (who: typeof a, offerId: string, action: string) => who.raw("POST", `/api/courier/offers/${offerId}`, { action });
  const pending = (missionId: string) => prisma.missionOffer.findFirst({ where: { missionId, status: "PENDING" } });
  const courierOf = async (orderId: string) => (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).courierId;

  const run = await newRun();

  await step("avant une heure : pas de cession", async () => {
    assert.equal((await cede(a, run.mission.id)).status, 409);
    assert.equal(await pending(run.mission.id), null);
  });

  await step("après une heure : un seul rappel au livreur", async () => {
    await late(run.mission.id);
    await runCessionJob();
    const turn = await prisma.missionAssignment.findFirstOrThrow({ where: { missionId: run.mission.id, endedAt: null } });
    assert.ok(turn.cessionRemindedAt);
    await runCessionJob();
    const again = await prisma.missionAssignment.findUniqueOrThrow({ where: { id: turn.id } });
    assert.equal(again.cessionRemindedAt?.getTime(), turn.cessionRemindedAt?.getTime());
    const me = (await a.raw("GET", "/api/courier/me")).data;
    assert.equal(me.missions.find((m: { id: string }) => m.id === run.mission.id)?.canCede, true);
  });

  let first = "";
  await step("cession : proposée à un seul livreur, sans le client ; rien ne change encore", async () => {
    assert.equal((await cede(b, run.mission.id)).status, 404, "seul le titulaire cède");
    const res = await cede(a, run.mission.id);
    assert.equal(res.status, 200, res.data.error);
    assert.equal(res.data.offered, true);
    await cede(a, run.mission.id);
    assert.equal(await prisma.missionOffer.count({ where: { missionId: run.mission.id } }), 1);
    const offer = (await pending(run.mission.id))!;
    first = offer.toCourierId;
    const me = (await riders.get(first)!.raw("GET", "/api/courier/me")).data;
    assert.equal(me.offers.length, 1);
    assert.equal(me.offers[0].destination, "Gombe");
    assert.ok(!JSON.stringify(me.offers).includes("999999999"));
    assert.equal(await courierOf(run.order.id), holder);
  });

  await step("refus : proposée au suivant ; son acceptation transfère la course", async () => {
    const offer = (await pending(run.mission.id))!;
    assert.equal((await answer(a, offer.id, "accept")).status, 404, "pas pour le titulaire");
    assert.equal((await answer(riders.get(first)!, offer.id, "decline")).status, 200);
    const next = (await pending(run.mission.id))!;
    assert.ok(next && next.toCourierId !== first && next.toCourierId !== holder);
    const taker = riders.get(next.toCourierId)!;
    const res = await answer(taker, next.id, "accept");
    assert.equal(res.status, 200, res.data.error);
    assert.equal(await courierOf(run.order.id), next.toCourierId);
    const mission = await prisma.deliveryMission.findUniqueOrThrow({ where: { id: run.mission.id }, include: { assignments: true } });
    assert.equal(mission.courierId, next.toCourierId);
    assert.equal(mission.assignments.filter((t) => !t.endedAt).length, 1);
    assert.equal((await answer(taker, next.id, "accept")).status, 409);
    // L'ancien livreur n'a plus aucun droit.
    assert.equal((await a.raw("POST", `/api/courier/jobs/${run.order.id}/stage`, { action: "accept" })).status, 404);
  });

  await step("colis retiré entre-temps : l'acceptation est refusée", async () => {
    const other = await newRun();
    await late(other.mission.id);
    await cede(a, other.mission.id);
    const offer = (await pending(other.mission.id))!;
    await prisma.order.update({ where: { id: other.order.id }, data: { courierPickedUpAt: new Date() } });
    assert.equal((await answer(riders.get(offer.toCourierId)!, offer.id, "accept")).status, 409);
    assert.equal(await courierOf(other.order.id), holder);
  });

  await step("sans réponse, puis personne : la course reste au premier", async () => {
    const alone = await newRun();
    await late(alone.mission.id);
    await cede(a, alone.mission.id);
    await runCessionJob(new Date(Date.now() + 11 * 60_000));
    await runCessionJob(new Date(Date.now() + 22 * 60_000));
    const offers = await prisma.missionOffer.findMany({ where: { missionId: alone.mission.id } });
    assert.deepEqual(offers.map((o) => o.status).sort(), ["EXPIRED", "EXPIRED"]);
    assert.equal(await courierOf(alone.order.id), holder);
    const res = await cede(a, alone.mission.id);
    assert.equal(res.data.offered, false);
  });

  await step("réaffectation par la société : motif obligatoire, gardé dans l'historique", async () => {
    const moved = await newRun();
    await prisma.courierCompanyMember.create({ data: { companyId: company.id, userId: seller.id } });
    const path = `/api/missions/${moved.mission.id}?companyId=${company.id}`;
    const none = await seller.raw("POST", path, { action: "assign", courierId: ids[1] });
    assert.equal(none.status, 400);
    assert.match(none.data.error, /motif/i);
    assert.equal(await courierOf(moved.order.id), holder);
    const done = await seller.raw("POST", path, { action: "assign", courierId: ids[1], reason: "Panne de moto" });
    assert.equal(done.status, 200, done.data.error);
    assert.equal(await courierOf(moved.order.id), ids[1]);
    const turn = await prisma.missionAssignment.findFirstOrThrow({ where: { missionId: moved.mission.id, endedAt: null } });
    assert.equal(turn.reason, "Panne de moto");
    assert.equal(turn.actorUserId, seller.id);
  });

  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
