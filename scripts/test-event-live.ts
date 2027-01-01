/**
 * Directs des événements — vraies routes appelées sans serveur, avec une fausse
 * salle vidéo : annonce, caméra, 5 minutes gratuites, coupure, billet, forfait
 * (PIN, idempotence), rediffusion réservée aux payants, forfait prolongé quand
 * le direct est manqué, part des artistes (40 % plateforme, 60 % artistes).
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-event-live.ts
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/test/i.test(dbName)) {
  console.error("Refus : ce test écrit des données, il faut une base de test (nom *test*).");
  process.exit(2);
}
process.env.BETTER_AUTH_SECRET ||= randomBytes(32).toString("hex");
process.env.WALLET_PIN_PEPPER ||= randomBytes(32).toString("hex");

// ─── Next hors serveur : en-têtes de la requête en cours, cache sans effet ──
const testState = { headers: new Headers() };
const require = createRequire(import.meta.url);
const stub = (name: string, exports: Record<string, unknown>) => {
  const file = require.resolve(name);
  require.cache[file] = { id: file, filename: file, loaded: true, exports } as NodeJS.Module;
};
stub("next/headers", {
  headers: async () => testState.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set() {}, delete() {} }),
});
stub("next/cache", { revalidatePath() {}, revalidateTag() {}, unstable_cache: (fn: unknown) => fn });

async function main() {
  const uploads = await mkdtemp(path.join(tmpdir(), "direct-test-"));
  process.env.UPLOAD_DIR = path.join(uploads, "uploads");

  const { prisma } = await import("../src/lib/prisma");
  const { setLiveRoom } = await import("../src/lib/events/live-room.server");
  const live = await import("../src/lib/events/live.server");
  const liveRoute = await import("../src/app/api/events/[id]/live/route");
  const broadcast = await import("../src/app/api/events/[id]/broadcast/route");
  const replay = await import("../src/app/api/events/[id]/replay/route");
  const today = await import("../src/app/api/events/today/route");
  const mine = await import("../src/app/api/events/mine/route");
  const passes = await import("../src/app/api/live-passes/route");
  const prices = await import("../src/app/api/admin/live-passes/route");
  const reports = await import("../src/app/api/reports/platform-fees/route");

  // ─── Fausse salle vidéo ──
  const room = { camera: false, connected: new Set<string>(), kicked: [] as string[], inputs: new Set<string>() };
  const fake = {
    configured: () => true,
    cameraOn: async () => room.camera,
    viewers: async () => [...room.connected],
    kick: async (_event: string, identity: string) => {
      room.kicked.push(identity);
      room.connected.delete(identity);
    },
    token: async (event: string, identity: string, _name: string, ttl: number) => {
      room.connected.add(identity);
      return { url: "wss://test.invalid", token: `${event}:${identity}:${ttl}` };
    },
    createInput: async (event: string) => {
      room.inputs.add(`in-${event}`);
      return { id: `in-${event}`, url: "rtmp://test.invalid/live", key: "cle-secrete" };
    },
    getInput: async (id: string) =>
      room.inputs.has(id) ? { id, url: "rtmp://test.invalid/live", key: "cle-secrete" } : null,
    removeInput: async (id: string) => {
      room.inputs.delete(id);
    },
    close: async () => {
      room.connected.clear();
    },
  };
  /** Allume ou éteint la caméra (le cache de 5 s est vidé). */
  const camera = (on: boolean) => {
    room.camera = on;
    setLiveRoom(fake);
  };
  camera(false);

  const tag = `direct-${Date.now().toString(36)}`;
  const results: { name: string; ok: boolean }[] = [];
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}`);
    } catch (error) {
      results.push({ name, ok: false });
      console.log(`  ✗ ${name}\n      ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ─── Données ──
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents = 0) => {
    phoneSeq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24397${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    await prisma.wallet.create({
      data: { userId: user.id, currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents },
    });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3_600_000) } });
    return { user, token };
  };
  const organizer = await mkUser("organizer");
  const visitor = await mkUser("visitor");
  const holder = await mkUser("holder");
  const rich = await mkUser("rich", 5_000);
  const poor = await mkUser("poor", 10);
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const system = await ensureSystemOrganization();
  const admin = await mkUser("admin");
  await prisma.member.create({ data: { userId: admin.user.id, organizationId: system.id, role: "owner" } });

  const minutes = (n: number) => new Date(Date.now() + n * 60_000);
  const mkEvent = async (title: string, startsAt: Date, endsAt: Date) =>
    prisma.event.create({
      data: {
        title: `${tag} ${title}`,
        venue: "Stade",
        city: "Kinshasa",
        status: "ON_SALE",
        organizerName: "Orchestre",
        organizerUserId: organizer.user.id,
        createdByUserId: admin.user.id,
        startsAt,
        endsAt,
        ticketTypes: { create: { name: "Entrée", priceCents: 500, quota: 100 } },
      },
      include: { ticketTypes: true },
    });
  const concert = await mkEvent("concert", minutes(-5), minutes(120));
  await prisma.ticket.create({
    data: {
      eventId: concert.id,
      typeId: concert.ticketTypes[0]!.id,
      buyerUserId: holder.user.id,
      purchaseCents: 500,
      platformFeeCents: 50,
      organizerCents: 450,
      qrPayload: `${tag}-qr`,
      qrHmac: `${tag}-hmac`,
      code: `${tag}-code`,
    },
  });

  type Json = Record<string, any>;
  async function call(
    handler: (req: Request, ctx: any) => Promise<Response | undefined>,
    {
      method = "GET",
      url = "/",
      body,
      raw,
      token,
      id,
      headers = {},
    }: {
      method?: string;
      url?: string;
      body?: unknown;
      raw?: Buffer;
      token?: string;
      id?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    testState.headers = new Headers({
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    });
    const req = new Request(`http://localhost${url}`, {
      method,
      headers: testState.headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : raw ? { body: new Uint8Array(raw) } : {}),
    });
    const res = (await handler(req, { params: Promise.resolve({ id: id ?? "" }) }))!;
    const type = res.headers.get("content-type") ?? "";
    const json = (type.includes("json") ? await res.json() : {}) as Json;
    const bytes = type.includes("json") ? null : Buffer.from(await res.arrayBuffer());
    return { status: res.status, json, bytes, headers: res.headers };
  }

  const info = (token?: string, id = concert.id) => call(liveRoute.GET, { token, id });
  const join = (token?: string, id = concert.id) => call(liveRoute.POST, { method: "POST", token, id });
  const studio = (action: string, token = organizer.token, id = concert.id) =>
    call(broadcast.POST, { method: "POST", token, id, body: { action } });

  await step("sans annonce, le direct n'existe pas", async () => {
    assert.equal((await info(visitor.token)).json.enabled, false);
    assert.equal((await join(visitor.token)).status, 404);
  });

  await step("seuls l'organisateur et l'équipe pilotent le direct", async () => {
    assert.equal((await studio("prepare", visitor.token)).status, 403);
    assert.equal((await call(broadcast.GET, { token: visitor.token, id: concert.id })).status, 403);
    assert.equal((await call(broadcast.GET, { id: concert.id })).status, 401);
    const prepared = await studio("prepare");
    assert.equal(prepared.status, 200, JSON.stringify(prepared.json));
    assert.equal(prepared.json.camera.key, "cle-secrete");
    assert.equal((await call(broadcast.GET, { token: admin.token, id: concert.id })).status, 200);
  });

  await step("avant la caméra : on attend, sans entamer les minutes", async () => {
    const res = await join(visitor.token);
    assert.equal(res.json.state, "SOON");
    assert.equal(res.json.token, undefined);
    assert.equal(await prisma.eventViewer.count({ where: { eventId: concert.id } }), 0);
    const list = await call(today.GET, { url: "/api/events/today?tz=-60" });
    assert.ok(list.json.events.some((row: Json) => row.id === concert.id && row.live === false));
  });

  await step("caméra allumée : direct, et compte obligatoire", async () => {
    camera(true);
    assert.equal((await info()).json.state, "LIVE");
    assert.equal((await join()).status, 401);
    const list = await call(today.GET, { url: "/api/events/today?tz=-60" });
    assert.ok(list.json.events.some((row: Json) => row.id === concert.id && row.live === true));
  });

  await step("5 minutes gratuites : un jeton court, le même compteur au retour", async () => {
    const first = await join(visitor.token);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.paid, false);
    assert.ok(first.json.previewRemainingMs > 4.9 * 60_000);
    const ttl = Number(first.json.token.split(":").pop());
    assert.ok(ttl <= 330, `jeton trop long : ${ttl} s`);
    await prisma.eventViewer.updateMany({
      where: { eventId: concert.id, userId: visitor.user.id },
      data: { previewStartedAt: minutes(-2) },
    });
    const again = await join(visitor.token);
    assert.ok(again.json.previewRemainingMs <= 3 * 60_000 + 1000);
    assert.ok((await info(visitor.token)).json.previewRemainingMs <= 3 * 60_000 + 1000);
  });

  await step("après 5 minutes : paiement demandé et spectateur coupé", async () => {
    await prisma.eventViewer.updateMany({
      where: { eventId: concert.id, userId: visitor.user.id },
      data: { previewStartedAt: minutes(-6) },
    });
    room.connected.add(visitor.user.id);
    assert.equal(await live.enforceRoom(concert.id, true), 1);
    assert.ok(room.kicked.includes(visitor.user.id));
    const res = await join(visitor.token);
    assert.equal(res.status, 402);
    assert.equal(res.json.code, "PAYWALL");
    assert.equal(res.json.token, undefined);
  });

  await step("revenu avec son ancien jeton : recoupé", async () => {
    room.connected.add(visitor.user.id);
    room.kicked.length = 0;
    assert.equal(await live.enforceRoom(concert.id, true), 1);
    assert.deepEqual(room.kicked, [visitor.user.id]);
  });

  await step("billet et organisateur : sans limite", async () => {
    for (const who of [holder, organizer]) {
      const res = await join(who.token);
      assert.equal(res.status, 200);
      assert.equal(res.json.paid, true);
      assert.equal(res.json.previewRemainingMs, null);
    }
    assert.equal(await live.enforceRoom(concert.id, true), 0);
    assert.equal((await info(holder.token)).json.right, "TICKET");
  });

  await step("prix des forfaits : 10 $ le mois au départ ; admin seulement, 0 = pas vendu", async () => {
    const start = await call(prices.GET, { token: admin.token });
    assert.deepEqual(start.json.passes, { dayCents: 0, monthCents: 1000 });
    assert.equal(
      (await call(prices.PATCH, { method: "PATCH", token: organizer.token, body: { dayCents: 1, monthCents: 1 } })).status,
      403,
    );
    const zero = await call(prices.PATCH, { method: "PATCH", token: admin.token, body: { dayCents: 0, monthCents: 0 } });
    assert.equal(zero.status, 200, JSON.stringify(zero.json));
  });

  const buy = (who: { token: string }, kind: "DAY" | "MONTH", key = randomBytes(16).toString("hex"), accept = true) =>
    call(passes.POST, {
      method: "POST",
      url: "/api/live-passes",
      token: who.token,
      body: { kind, acceptedNonRefundable: accept },
      headers: { "idempotency-key": key },
    });

  await step("forfait non proposé, puis acheté une seule fois", async () => {
    assert.equal((await buy(rich, "DAY")).status, 409);
    await call(prices.PATCH, { method: "PATCH", token: admin.token, body: { dayCents: 300, monthCents: 2000 } });
    assert.equal((await buy(rich, "DAY", randomBytes(16).toString("hex"), false)).status, 400);
    const short = await buy(poor, "DAY");
    assert.equal(short.status, 402, JSON.stringify(short.json));

    const key = randomBytes(16).toString("hex");
    const first = await buy(rich, "DAY", key);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.chargedCents, 300);
    const again = await buy(rich, "DAY", key);
    assert.equal(again.json.pass.id, first.json.pass.id);
    assert.equal((await buy(rich, "DAY")).status, 409, "deux forfaits en même temps");

    const wallet = await prisma.wallet.findFirstOrThrow({ where: { userId: rich.user.id } });
    assert.equal(wallet.usdCents, 4_700);
    assert.equal(await prisma.livePass.count({ where: { userId: rich.user.id } }), 1);
    const fees = await prisma.platformFee.findMany({
      where: { kind: "LIVE_PASS", sourceRef: `live_pass:${first.json.pass.id}` },
    });
    assert.equal(fees.length, 1);
    assert.equal(fees[0]!.amountCents, 120, "40 % pour la plateforme");
    assert.equal(fees[0]!.partnerShareCents, 180, "60 % pour les artistes");
    const pass = await prisma.livePass.findUniqueOrThrow({ where: { id: first.json.pass.id } });
    assert.equal(pass.organizerCents, 180);
    assert.equal(pass.settledAt, null);
    const res = await join(rich.token);
    assert.equal(res.status, 200);
    assert.equal(res.json.paid, true);
    assert.equal((await info(rich.token)).json.right, "PASS");
  });

  await step("direct terminé : salle fermée, plus de lecture", async () => {
    const ended = await studio("end");
    assert.equal(ended.status, 200, JSON.stringify(ended.json));
    assert.equal(room.inputs.size, 0);
    camera(false);
    assert.equal((await info(holder.token)).json.state, "ENDED");
    assert.equal((await join(holder.token)).json.token, undefined);
  });

  const video = randomBytes(64 * 1024);
  const put = (offset: number, chunk: Buffer, token = organizer.token) =>
    call(replay.PUT, {
      method: "PUT",
      url: `/api/events/${concert.id}/replay?offset=${offset}&total=${video.length}&ext=mp4`,
      id: concert.id,
      token,
      raw: chunk,
      headers: { "content-length": String(chunk.length) },
    });

  await step("rediffusion envoyée par morceaux, reprise après un trou", async () => {
    assert.equal((await put(0, video.subarray(0, 100), visitor.token)).status, 403);
    assert.equal((await put(0, video.subarray(0, 40_000))).status, 200);
    const gap = await put(50_000, video.subarray(50_000));
    assert.equal(gap.status, 409);
    assert.equal(gap.json.received, 40_000);
    const last = await put(40_000, video.subarray(40_000));
    assert.equal(last.status, 200, JSON.stringify(last.json));
    assert.equal(last.json.ready, true);
  });

  await step("rediffusion : réservée à qui a payé, lecture par plages", async () => {
    const paid = await info(holder.token);
    assert.equal(paid.json.state, "REPLAY");
    assert.ok(paid.json.replayUrl);
    assert.equal((await info(visitor.token)).json.replayUrl, null);
    assert.equal((await info()).json.replayUrl, null);

    const url = String(paid.json.replayUrl);
    const full = await call(replay.GET, { url, id: concert.id });
    assert.equal(full.status, 200);
    assert.ok(full.bytes!.equals(video));
    const part = await call(replay.GET, { url, id: concert.id, headers: { range: "bytes=10-19" } });
    assert.equal(part.status, 206);
    assert.ok(part.bytes!.equals(video.subarray(10, 20)));
    assert.equal(part.headers.get("content-range"), `bytes 10-19/${video.length}`);
    assert.equal((await call(replay.GET, { url: `${url}x`, id: concert.id })).status, 403);

    // Billet remboursé : le lien déjà donné ne lit plus.
    await prisma.ticket.updateMany({ where: { buyerUserId: holder.user.id }, data: { status: "REFUNDED" } });
    assert.equal((await call(replay.GET, { url, id: concert.id })).status, 403);
    await prisma.ticket.updateMany({ where: { buyerUserId: holder.user.id }, data: { status: "PAID" } });
  });

  await step("« Mes directs » : ce qui a été payé", async () => {
    for (const who of [holder, rich]) {
      const res = await call(mine.GET, { token: who.token });
      assert.ok(res.json.events.some((row: Json) => row.id === concert.id && row.state === "REPLAY"));
    }
    assert.equal((await call(mine.GET, { token: visitor.token })).json.events.length, 0);
    assert.equal((await call(mine.GET, { token: rich.token })).json.passes.length, 1);
    assert.equal((await call(mine.GET)).status, 401);
  });

  await step("direct jamais diffusé : le forfait gagne un jour, une seule fois", async () => {
    const before = await prisma.livePass.findFirstOrThrow({ where: { userId: rich.user.id } });
    const missed = await mkEvent("annulé", minutes(30), minutes(90));
    await prisma.event.update({ where: { id: missed.id }, data: { liveEnabled: true, status: "CANCELLED" } });
    await live.runEventPassJob();
    const after = await prisma.livePass.findFirstOrThrow({ where: { userId: rich.user.id } });
    assert.equal(after.endsAt.getTime() - before.endsAt.getTime(), 24 * 60 * 60_000);
    await live.runEventPassJob();
    const twice = await prisma.livePass.findFirstOrThrow({ where: { userId: rich.user.id } });
    assert.equal(twice.endsAt.getTime(), after.endsAt.getTime());
    const diffused = await prisma.event.findUniqueOrThrow({ where: { id: concert.id } });
    assert.ok(diffused.liveStartedAt, "le direct diffusé est noté");
    assert.equal(diffused.passExtendedAt, null);
  });

  const organizerCents = async () =>
    (await prisma.wallet.findFirstOrThrow({ where: { userId: organizer.user.id } })).usdCents;
  const treasury = async () =>
    (await prisma.platformTreasury.findUniqueOrThrow({ where: { id: "chipshop" } })).usdCents;
  const after = (end: Date, hours: number) => new Date(end.getTime() + hours * 3_600_000);

  await step("part des artistes : versée un jour après le forfait, une seule fois", async () => {
    const pass = await prisma.livePass.findFirstOrThrow({ where: { userId: rich.user.id } });
    const box = await treasury();
    assert.equal(await live.settlePassShares(new Date()), 0);
    assert.equal(await live.settlePassShares(after(pass.endsAt, 23)), 0);
    assert.equal(await organizerCents(), 0);

    assert.equal(await live.settlePassShares(after(pass.endsAt, 25)), 1);
    assert.equal(await live.settlePassShares(after(pass.endsAt, 26)), 0);
    assert.equal(await organizerCents(), 180);
    assert.equal(await treasury(), box - 180);
    const shares = await prisma.livePassShare.findMany({ where: { passId: pass.id } });
    assert.deepEqual(shares.map((row) => [row.eventId, row.amountCents]), [[concert.id, 180]]);
    assert.equal(await prisma.walletTransaction.count({ where: { reference: `PASS-OUT-${shares[0]!.id}` } }), 1);
  });

  /** Forfait terminé depuis 30 h, écrit directement, sa part déjà en caisse. */
  const oldPass = async (startHoursAgo: number, cents: number) => {
    await prisma.platformTreasury.update({ where: { id: "chipshop" }, data: { usdCents: { increment: cents } } });
    return prisma.livePass.create({
      data: {
        userId: visitor.user.id,
        kind: "DAY",
        priceCents: 200,
        startsAt: minutes(-startHoursAgo * 60),
        endsAt: minutes(-30 * 60),
        organizerBps: 6000,
        organizerCents: cents,
      },
    });
  };

  await step("concert encore en cours : on attend ; ensuite parts égales au centime", async () => {
    const pass = await oldPass(54, 101);
    const early = await mkEvent("tôt", minutes(-40 * 60), minutes(-38 * 60));
    const long = await mkEvent("long", minutes(-31 * 60), minutes(60));
    await prisma.event.updateMany({
      where: { id: { in: [early.id, long.id] } },
      data: { liveEnabled: true, liveStartedAt: minutes(-31 * 60) },
    });
    const before = await organizerCents();
    assert.equal(await live.settlePassShares(), 0);
    await prisma.event.update({ where: { id: long.id }, data: { liveEndedAt: new Date() } });
    assert.equal(await live.settlePassShares(), 1);
    const shares = await prisma.livePassShare.findMany({
      where: { passId: pass.id },
      orderBy: { amountCents: "desc" },
    });
    assert.deepEqual(shares.map((row) => [row.eventId, row.amountCents]), [[early.id, 51], [long.id, 50]]);
    assert.equal(await organizerCents(), before + 101);
  });

  await step("aucun concert diffusé : la somme reste à la plateforme", async () => {
    const pass = await oldPass(31, 120);
    await prisma.event.updateMany({
      where: { id: { not: concert.id }, title: { startsWith: tag } },
      data: { liveStartedAt: null },
    });
    const box = await treasury();
    const before = await organizerCents();
    assert.equal(await live.settlePassShares(), 1);
    assert.equal(await organizerCents(), before);
    assert.equal(await treasury(), box);
    assert.equal(await prisma.platformFee.count({ where: { sourceRef: `live_pass_rest:${pass.id}` } }), 1);
  });

  await step("artiste sans compte : Kuetu Shop encaisse sa part, comptée dans les bénéfices", async () => {
    const pass = await oldPass(54, 101);
    const known = await mkEvent("connu", minutes(-36 * 60), minutes(-34 * 60));
    // Aucun compte choisi à la création : la fiche porte celui de l'admin.
    const unknown = await mkEvent("inconnu", minutes(-35 * 60), minutes(-33 * 60));
    await prisma.event.update({
      where: { id: unknown.id },
      data: { organizerUserId: admin.user.id, organizerName: "Orchestre sans compte" },
    });
    await prisma.event.updateMany({
      where: { id: { in: [known.id, unknown.id] } },
      data: { liveEnabled: true, liveStartedAt: minutes(-35 * 60) },
    });
    const box = await treasury();
    const before = await organizerCents();
    assert.equal(await live.settlePassShares(), 1);

    const shares = await prisma.livePassShare.findMany({ where: { passId: pass.id }, orderBy: { amountCents: "desc" } });
    assert.deepEqual(
      shares.map((row) => [row.eventId, row.amountCents, row.heldByPlatform]),
      [[known.id, 51, false], [unknown.id, 50, true]],
    );
    assert.equal(await organizerCents(), before + 51);
    const adminWallet = await prisma.wallet.findFirstOrThrow({ where: { userId: admin.user.id } });
    assert.equal(adminWallet.usdCents, 0, "l'admin ne reçoit rien");
    assert.equal(await treasury(), box - 51, "la part sans compte reste en caisse");
    const fee = await prisma.platformFee.findFirstOrThrow({ where: { sourceRef: `live_pass_share:${shares[1]!.id}` } });
    assert.equal(fee.kind, "LIVE_PASS_HELD");
    assert.equal(fee.netAmountCents, 50);
    assert.match(fee.note ?? "", /Orchestre sans compte/);

    const report = await call(reports.GET, { token: admin.token, url: "/api/reports/platform-fees?period=30d" });
    assert.equal(report.status, 200, JSON.stringify(report.json));
    const row = report.json.bySource.find((item: Json) => item.source === "livePassHeld");
    assert.equal(row.shipshopNetUsdCents, 50);
    assert.ok(report.json.fees.some((item: Json) => item.note?.includes("Orchestre sans compte")));

    const { buildPlatformReport } = await import("../src/lib/report-export/platform");
    const doc = await buildPlatformReport({
      range: { label: "test", from: null, created: undefined },
      kind: "LIVE_PASS_HELD",
      tz: -60,
    });
    assert.ok(JSON.stringify(doc.sections).includes("Orchestre sans compte"), "l'export nomme l'artiste");
  });

  await step("la part des artistes se règle par l'admin", async () => {
    const patch = (organizerBps: number) =>
      call(prices.PATCH, {
        method: "PATCH",
        token: admin.token,
        body: { dayCents: 300, monthCents: 2000, organizerBps },
      });
    assert.equal((await patch(10_001)).status, 400);
    assert.equal((await patch(5000)).json.organizerBps, 5000);
    assert.equal((await call(prices.GET, { token: admin.token })).json.organizerBps, 5000);
    assert.equal((await patch(6000)).status, 200);
  });

  setLiveRoom(null);
  await rm(uploads, { recursive: true, force: true });
  await prisma.$disconnect();
  const failed = results.filter((row) => !row.ok).length;
  console.log(`\n${results.length - failed}/${results.length} réussis`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
