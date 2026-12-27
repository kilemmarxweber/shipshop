/**
 * Retrait des notifications par les téléphones Android sans jeton push : la
 * réponse part dès qu'une alerte arrive, jamais celle d'un autre compte, et une
 * seule lecture sert tous les téléphones en attente (Sentry 170056241). Base de TEST.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-push-inbox-api.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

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

type Answer = { registered: boolean; longPoll: boolean; notifications: { jobId: string; title: string }[] };

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { databaseNow, waitForDelivery } = await import("../src/lib/notify/pull");
  const tag = `pul-${Date.now().toString(36)}`;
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
    const pull = async (token: string, wait?: number, ack: string[] = []) => {
      const startedAt = Date.now();
      const response = await fetch(`${BASE}/api/push/inbox`, {
        method: "POST",
        headers: { cookie, origin: BASE, "content-type": "application/json" },
        body: JSON.stringify({ token, ack, ...(wait ? { wait } : {}) }),
      });
      const data = (await response.json()) as Answer;
      assert.equal(response.status, 200, JSON.stringify(data));
      return { ...data, ms: Date.now() - startedAt };
    };
    return { id: user.id, pull };
  }
  const mkDevice = (userId: string) =>
    prisma.pushDevice.create({
      data: { userId, token: `pull:${randomUUID()}`, platform: "android", transport: "pull" },
    });
  const alert = (userId: string, deviceId: string, title: string) =>
    prisma.notificationJob.create({
      data: {
        userId,
        eventType: "TEST",
        category: "orders",
        priority: "high",
        title,
        body: title,
        dedupeKey: `${tag}:${randomUUID()}`,
        status: "SENT",
        deliveries: { create: { deviceId, status: "WAITING" } },
      },
      select: { id: true, deliveries: { select: { id: true } } },
    });

  console.log(`Retrait des notifications — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const [ada, ben] = await Promise.all([mkUser("ada"), mkUser("ben")]);
  const phone = await mkDevice(ada.id);
  // Chauffe : compilation de la route, sans effet sur les durées mesurées ensuite.
  await ada.pull(phone.token);

  await step("rien de neuf : la réponse arrive au bout de l'attente demandée", async () => {
    const res = await ada.pull(phone.token, 3);
    assert.equal(res.registered, true);
    assert.equal(res.longPoll, true);
    assert.equal(res.notifications.length, 0);
    assert.ok(res.ms >= 2_900 && res.ms < 6_000, `${res.ms} ms`);
  });

  await step("une alerte pendant l'attente : réponse tout de suite, avec l'alerte", async () => {
    const waiting = ada.pull(phone.token, 20);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const job = await alert(ada.id, phone.id, "Colis récupéré");
    const res = await waiting;
    assert.deepEqual(res.notifications.map((n) => n.jobId), [job.id]);
    // Accusé au passage suivant : elle ne revient plus.
    const after = await ada.pull(phone.token, undefined, job.deliveries.map((row) => row.id));
    assert.equal(after.notifications.length, 0);
    // En dernier : une machine lente ne doit pas laisser l'alerte à l'étape suivante.
    assert.ok(res.ms < 6_000, `${res.ms} ms`);
  });

  await step("téléphone passé d'un compte à l'autre : l'alerte du premier ne sort jamais", async () => {
    const waiting = ada.pull(phone.token, 4);
    await new Promise((resolve) => setTimeout(resolve, 800));
    await alert(ben.id, phone.id, "Privé : pour l'ancien compte");
    const res = await waiting;
    assert.deepEqual(res.notifications.map((n) => n.title), []);
    assert.ok(res.ms >= 3_900, `${res.ms} ms`);
  });

  await step("le téléphone d'un autre compte : à réenregistrer, sans attendre", async () => {
    const res = await ben.pull(phone.token, 5);
    assert.equal(res.registered, false);
    assert.ok(res.ms < 2_500, `${res.ms} ms`);
  });

  await step("demande coupée par l'app : l'attente s'arrête", async () => {
    const stop = new AbortController();
    const startedAt = Date.now();
    const waiting = waitForDelivery({
      userId: ada.id,
      deviceId: phone.id,
      since: await databaseNow(),
      maxMs: 20_000,
      signal: stop.signal,
    });
    setTimeout(() => stop.abort(), 300);
    assert.equal(await waiting, false);
    assert.ok(Date.now() - startedAt < 1_500);
  });

  await step("20 téléphones en attente : une lecture par tour, et chacun ne reçoit que son alerte", async () => {
    const phones = await Promise.all(Array.from({ length: 20 }, () => mkDevice(ada.id)));
    const pool = (globalThis as unknown as { pgPool: { query: (...args: unknown[]) => unknown } }).pgPool;
    const query = pool.query.bind(pool);
    let reads = 0;
    pool.query = (...args: unknown[]) => {
      const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string }).text;
      if (/^SELECT[\s\S]*FROM "public"\."push_delivery"/.test(sql ?? "")) reads += 1;
      return query(...args);
    };
    try {
      const since = await databaseNow();
      const waits = phones.map((row) =>
        waitForDelivery({ userId: ada.id, deviceId: row.id, since, maxMs: 6_000 }),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      await alert(ada.id, phones[7]!.id, "Pour le huitième téléphone");
      const arrived = await Promise.all(waits);
      assert.deepEqual(arrived.flatMap((ok, i) => (ok ? [i] : [])), [7]);
      console.log(`      ${reads} lectures pour 20 téléphones pendant 6 s`);
      assert.ok(reads >= 2 && reads <= 6, `${reads} lectures`);
    } finally {
      pool.query = query;
    }
  });

  await prisma.user.deleteMany({ where: { id: { in: [ada.id, ben.id] } } });
  console.log(failed ? `\n${failed} échec(s)` : "\nTout est bon");
  process.exit(failed ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
