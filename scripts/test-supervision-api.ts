/**
 * Supervision des livraisons : historique, échéance figée, plaintes, droits et
 * alertes. Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3000 \
 *     node --import tsx scripts/test-supervision-api.ts
 *
 * KEEP=1 garde les comptes et écrit leurs identifiants dans KEEP_FILE.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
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

const PASSWORD = "Test-only-9x!kv";
const minutes = (value: number) => new Date(Date.now() + value * 60_000);

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const { runSupervisionJob } = await import("../src/lib/supervision/job");
  const tag = `sup-${Date.now().toString(36)}`;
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
    const email = `${tag}-${role}@test.local`;
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${tag} ${role}`, email, password: PASSWORD }),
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
    return { id: user.id, email, raw };
  }

  console.log(`Supervision — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const admin = await mkUser("admin");
  const seller = await mkUser("seller");
  const buyer = await mkUser("buyer");
  const partner = await mkUser("partner");
  const rider = await mkUser("rider");
  const rider2 = await mkUser("rider2");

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
  const company = await prisma.courierCompany.create({ data: { legalName: `${tag} Express` } });
  await prisma.courierCompanyMember.create({ data: { companyId: company.id, userId: partner.id, role: "owner" } });
  const mkCourier = (user: { id: string }, name: string) =>
    prisma.courier.create({
      data: { name: `${tag} ${name}`, phone: "+243970000009", userId: user.id, companyId: company.id, isAvailable: true, lat: -4.32, lng: 15.31 },
    });
  const first = await mkCourier(rider, "Livreur A");
  const second = await mkCourier(rider2, "Livreur B");
  const mkOrder = (data: Record<string, unknown>) =>
    prisma.order.create({
      data: {
        buyerId: buyer.id,
        shopId: shop.id,
        productId: product.id,
        productCents: 1000,
        totalCents: 1000,
        fulfillmentType: "DELIVERY",
        deliveryCity: "Kinshasa",
        deliveryAddress: "Avenue du Test 1",
        deliveryLat: -4.33,
        deliveryLng: 15.32,
        paidAt: minutes(-200),
        ...data,
      },
    });
  const read = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { assignmentLog: { orderBy: { startedAt: "asc" } }, etaLog: true } });

  const late = await mkOrder({
    courierId: first.id, status: "OUT_FOR_DELIVERY", deliveryStage: "IN_TRANSIT",
    courierAcceptedAt: minutes(-180), courierPickedUpAt: minutes(-150), etaAt: minutes(-100),
  });
  const waiting = await mkOrder({
    courierId: first.id, status: "ASSIGNED", deliveryStage: "ASSIGNED", courierAcceptedAt: minutes(-5), etaAt: minutes(60),
  });

  await step("échéance = première heure annoncée + marge, et elle ne bouge plus", async () => {
    const before = await read(late.id);
    assert.equal(before.deliveryDueAt!.getTime(), before.etaAt!.getTime() + 60 * 60_000);
    await prisma.order.update({ where: { id: late.id }, data: { etaAt: minutes(90), deliveryDueAt: minutes(500) } });
    const after = await read(late.id);
    assert.equal(after.deliveryDueAt!.getTime(), before.deliveryDueAt!.getTime());
    assert.equal(after.etaLog.length, 2);
    assert.deepEqual(after.etaLog.map((r) => r.reason).sort(), ["INITIAL", "RECOMPUTED"]);
  });

  await step("l'historique des heures annoncées ne se modifie pas", async () => {
    await assert.rejects(prisma.deliveryEtaLog.updateMany({ where: { orderId: late.id }, data: { etaAt: minutes(0) } }));
  });

  await step("le nouveau livreur n'hérite pas de l'acceptation de l'ancien", async () => {
    await prisma.order.update({ where: { id: waiting.id }, data: { courierId: second.id } });
    const row = await read(waiting.id);
    assert.equal(row.courierAcceptedAt, null);
    assert.equal(row.assignmentLog.length, 2);
    assert.equal(row.assignmentLog[0]!.endReason, "REASSIGNED");
    assert.ok(row.assignmentLog[0]!.acceptedAt);
    assert.equal(row.assignmentLog[1]!.acceptedAt, null);
  });

  const complaintsUrl = `/api/orders/${late.id}/complaints`;
  await step("plainte : motif et description exigés, une seule ouverte par motif", async () => {
    assert.equal((await buyer.raw("POST", complaintsUrl, { reason: "LATE_AFTER_PICKUP", description: "court" })).status, 400);
    const sent = await buyer.raw("POST", complaintsUrl, { reason: "LATE_AFTER_PICKUP", description: "Le colis n'arrive toujours pas." });
    assert.equal(sent.status, 201, JSON.stringify(sent.data));
    assert.equal(sent.data.complaints.length, 1);
    const again = await buyer.raw("POST", complaintsUrl, { reason: "LATE_AFTER_PICKUP", description: "Toujours rien, je relance." });
    assert.equal(again.status, 409);
  });

  await step("droits : ni un autre client, ni la société, ni le vendeur", async () => {
    for (const other of [partner, seller, rider]) {
      assert.equal((await other.raw("GET", complaintsUrl)).status, 404);
      assert.equal((await other.raw("GET", "/api/admin/supervision")).status, 403);
    }
    assert.equal((await buyer.raw("GET", `/api/partners/${company.id}/supervision`)).status, 403);
  });

  await step("alerte de retard envoyée une seule fois, sans position GPS", async () => {
    await prisma.deliveryEtaLog.count();
    await prisma.$executeRawUnsafe(`ALTER TABLE "order" DISABLE TRIGGER delivery_supervision_before`);
    await prisma.order.update({ where: { id: late.id }, data: { deliveryDueAt: minutes(-40) } });
    await prisma.$executeRawUnsafe(`ALTER TABLE "order" ENABLE TRIGGER delivery_supervision_before`);
    await runSupervisionJob();
    await runSupervisionJob();
    const sent = await prisma.notificationJob.findMany({ where: { eventType: "DELIVERY_SUPERVISION", dedupeKey: { startsWith: `late` } } });
    for (const user of [admin, partner, buyer]) {
      assert.equal(sent.filter((n) => n.userId === user.id && n.dedupeKey.includes(late.id)).length, 1, user.email);
    }
  });

  let complaintId = "";
  await step("équipe : indicateurs, dossier, partenaire sollicité", async () => {
    const dash = await admin.raw("GET", "/api/admin/supervision?days=7");
    assert.equal(dash.status, 200, JSON.stringify(dash.data));
    const mine = dash.data.companies.find((c: { id: string }) => c.id === company.id);
    assert.ok(mine, "société absente du tableau");
    assert.equal(mine.openComplaints, 1);
    assert.equal(mine.pickedNotDelivered, 1);
    const list = await admin.raw("GET", "/api/admin/supervision?view=complaints");
    complaintId = list.data.complaints.find((c: { orderId: string }) => c.orderId === late.id).id;
    const dossier = await admin.raw("GET", `/api/admin/supervision?view=dossier&id=${complaintId}`);
    assert.equal(dossier.status, 200);
    assert.ok(dossier.data.etaHistory.length >= 2);
    assert.equal(dossier.data.assignments.length, 1);
    const asked = await admin.raw("POST", "/api/admin/supervision", { op: "complaint", id: complaintId, status: "PARTNER_ASKED", note: "Où se trouve le colis ?" });
    assert.equal(asked.status, 200, JSON.stringify(asked.data));
    const note = await admin.raw("POST", "/api/admin/supervision", { op: "request", kind: "NOTE", companyId: company.id, reason: "Note interne seulement" });
    assert.equal(note.status, 200);
  });

  await step("société : répond, conteste un avertissement, ne voit pas les notes", async () => {
    const url = `/api/partners/${company.id}/supervision`;
    await admin.raw("POST", "/api/admin/supervision", { op: "request", kind: "WARNING", companyId: company.id, reason: "Retards répétés cette semaine" });
    const view = await partner.raw("GET", url);
    assert.equal(view.status, 200, JSON.stringify(view.data));
    const kinds = view.data.actions.map((a: { kind: string }) => a.kind).sort();
    assert.deepEqual(kinds, ["EXPLANATION_REQUEST", "WARNING"]);
    const id = (kind: string) => view.data.actions.find((a: { kind: string }) => a.kind === kind).id;
    assert.equal((await partner.raw("POST", url, { id: id("EXPLANATION_REQUEST"), mode: "respond", text: "Panne de moto, reprise en cours." })).status, 200);
    assert.equal((await partner.raw("POST", url, { id: id("WARNING"), mode: "contest", text: "Retards dus à la boutique." })).status, 200);
    assert.equal((await partner.raw("POST", url, { id: id("WARNING"), mode: "contest", text: "Deuxième contestation" })).status, 409);
    const stored = await prisma.deliveryComplaint.findUniqueOrThrow({ where: { id: complaintId } });
    assert.equal(stored.partnerReply, "Panne de moto, reprise en cours.");
    const active = await prisma.courierCompany.findUniqueOrThrow({ where: { id: company.id } });
    assert.ok(active.isActive, "un avertissement ne suspend pas");
  });

  await step("clôture motivée, et la plainte close ne passe pas à « rejetée »", async () => {
    const close = (status: string, note: string) => admin.raw("POST", "/api/admin/supervision", { op: "complaint", id: complaintId, status, note });
    assert.equal((await close("RESOLVED", "ok")).status, 400);
    assert.equal((await close("RESOLVED", "Colis remis au client.")).status, 200);
    assert.equal((await close("REJECTED", "Changement d'avis")).status, 409);
  });

  await step("colis déjà parti : la course ne change de mains qu'au scan du nouveau livreur", async () => {
    const mission = await prisma.deliveryMission.create({ data: { buyerId: buyer.id, courierId: second.id, stops: [] } });
    await prisma.order.update({ where: { id: late.id }, data: { missionId: mission.id, deliveryStage: "IN_TRANSIT" } });
    const token = randomBytes(24).toString("base64url");
    await prisma.parcelLabel.create({
      data: { orderId: late.id, token, code: `SS-${tag.slice(-4).toUpperCase()}-TRSF`, readyAt: minutes(-160), readyByUserId: seller.id, scannedAt: minutes(-150), scannedByCourierId: first.id },
    });
    const scan = (confirm: boolean) => rider2.raw("POST", "/api/courier/pickup-scan", { scan: `SHIPSHOP-PARCEL:${token}`, confirm });
    const seen = await scan(false);
    assert.equal(seen.status, 200, JSON.stringify(seen.data));
    assert.equal((await read(late.id)).courierId, first.id, "vérifier ne transfère pas");
    const taken = await scan(true);
    assert.equal(taken.status, 200, JSON.stringify(taken.data));
    const row = await read(late.id);
    assert.equal(row.courierId, second.id);
    assert.deepEqual(row.assignmentLog.map((r) => r.endReason), ["TRANSFERRED", null]);
    assert.equal(await prisma.deliveryProof.count({ where: { orderId: late.id, kind: "TRANSFER" } }), 1);
    assert.equal(await prisma.supervisionAction.count({ where: { orderId: late.id, kind: "TRANSFER" } }), 1);
    assert.equal(await prisma.notificationJob.count({ where: { userId: rider.id, dedupeKey: { startsWith: `transfer-done:${late.id}` } } }), 1);
  });

  if (process.env.KEEP === "1") {
    writeFileSync(
      process.env.KEEP_FILE ?? "supervision-keep.json",
      JSON.stringify({ password: PASSWORD, admin: admin.email, buyer: buyer.email, partner: partner.email, orderId: late.id, companyId: company.id, tag }),
    );
  }
  await prisma.$disconnect();
  console.log(failed ? `${failed} échec(s)` : "Tout est vert.");
  process.exit(failed ? 1 : 0);
}

void main();
