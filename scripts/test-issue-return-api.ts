/**
 * Article déjà remis, rendu par le client : photos, accord de la boutique,
 * réception confirmée, puis seulement la décision. Base de TEST et serveur
 * lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-issue-return-api.ts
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
  const { getPublicUploadUrl } = await import("../src/lib/upload-url");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const tag = `ird-${Date.now().toString(36)}`;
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

  console.log(`Article rendu — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const [seller, buyer, admin, stranger] = [await mkUser("seller"), await mkUser("buyer"), await mkUser("admin"), await mkUser("x")];
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: admin.id, organizationId: system.id, role: "admin" } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} robe`, priceCents: 1000, category: "test", status: "ACTIVE" },
  });
  const photo = `${getPublicUploadUrl()}/${tag}.jpg`;

  /** Commande remise il y a une heure. */
  async function delivered() {
    const now = new Date(Date.now() - 3_600_000);
    const order = await prisma.order.create({
      data: {
        buyerId: buyer.id,
        shopId: shop.id,
        productId: product.id,
        productCents: 1000,
        totalCents: 1000,
        amountCents: 1000,
        fulfillmentType: "PICKUP",
        status: "PICKED_UP",
        pickupReceipt: {
          create: {
            code: `${tag}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase(),
            qrPayload: `${tag}-${Math.random()}`,
            scannedAt: now,
            redeemedAt: now,
          },
        },
      },
    });
    return order.id;
  }
  const report = (orderId: string, photos: string[]) =>
    buyer.raw("POST", `/api/orders/${orderId}/issues`, { type: "DEFECT", description: "La couture est déchirée", photos });
  const act = (who: typeof seller, orderId: string, issueId: string, action: string) =>
    who.raw("PATCH", `/api/orders/${orderId}/issues/${issueId}`, { action });
  const view = async (who: typeof seller, orderId: string) => (await who.raw("GET", `/api/orders/${orderId}/issues`)).data.issues[0];
  const told = async (userId: string, eventType: string, issueId: string, want = 1) => {
    const read = () => prisma.notificationJob.count({ where: { userId, eventType, dedupeKey: { contains: issueId } } });
    for (let i = 0; i < 25 && (await read()) < want; i += 1) await new Promise((done) => setTimeout(done, 200));
    return read();
  };

  const orderId = await delivered();
  let issueId = "";

  await step("photo d'un autre site refusée ; photo envoyée à Kwetu Shop acceptée", async () => {
    assert.equal((await report(orderId, ["https://ailleurs.test/pixel.jpg"])).status, 400);
    const res = await report(orderId, [photo]);
    assert.equal(res.status, 201, res.data.error);
    issueId = res.data.issue.id;
    for (const who of [buyer, seller, admin]) {
      const issue = await view(who, orderId);
      assert.deepEqual(issue.photos, [photo]);
      assert.equal(issue.returnState, "NONE");
    }
    assert.equal((await stranger.raw("GET", `/api/orders/${orderId}/issues`)).status, 403);
  });

  await step("ni le client ni un tiers n'autorise ; pas de réception avant l'accord", async () => {
    assert.equal((await act(buyer, orderId, issueId, "authorize_return")).status, 403);
    assert.equal((await act(stranger, orderId, issueId, "authorize_return")).status, 403);
    assert.equal((await act(seller, orderId, issueId, "confirm_return")).status, 409);
    assert.equal((await view(buyer, orderId)).returnState, "NONE");
  });

  await step("double appui sur « Autoriser » : un seul accord, une seule alerte", async () => {
    const answers = await Promise.all([1, 2, 3].map(() => act(seller, orderId, issueId, "authorize_return")));
    assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409, 409]);
    const lines = await prisma.deliveryEvent.count({
      where: { orderId, meta: { path: ["action"], equals: "issue_return_authorized" } },
    });
    assert.equal(lines, 1);
    assert.equal((await view(buyer, orderId)).returnState, "AUTHORIZED");
    assert.equal(await told(buyer.id, "BUYER_ITEM_RETURN_AUTHORIZED", issueId), 1);
    const messages = await prisma.message.count({ where: { orderIssueId: issueId, kind: "ISSUE_RESOLUTION" } });
    assert.equal(messages, 1);
  });

  await step("article pas encore revenu : ni clôture, ni échange, ni remboursement", async () => {
    assert.equal((await act(seller, orderId, issueId, "resolve")).status, 409);
    assert.equal((await act(seller, orderId, issueId, "confirm_change")).status, 409);
    const refund = await admin.raw("POST", `/api/admin/order-issues/${issueId}/refund`, {
      note: "Article déchiré",
      expectedRefundCents: 1000,
    });
    assert.equal(refund.status, 409, JSON.stringify(refund.data));
    assert.equal(refund.data.code, "RETURN_PENDING");
    assert.equal(await prisma.orderRefund.count({ where: { orderId } }), 0);
    assert.ok(["OPEN", "SELLER_REPLIED"].includes((await view(buyer, orderId)).status));
  });

  await step("la boutique a l'article : le client le sait, puis la boutique tranche", async () => {
    const res = await act(seller, orderId, issueId, "confirm_return");
    assert.equal(res.status, 200, res.data.error);
    assert.equal((await act(seller, orderId, issueId, "confirm_return")).status, 409);
    assert.equal((await act(seller, orderId, issueId, "authorize_return")).status, 409);
    assert.equal(await told(buyer.id, "BUYER_ITEM_RETURN_RECEIVED", issueId), 1);
    assert.equal((await act(seller, orderId, issueId, "confirm_change")).status, 200);
    assert.equal((await view(buyer, orderId)).status, "CHANGE_CONFIRMED");
    assert.equal((await act(seller, orderId, issueId, "authorize_return")).status, 400, "dossier clos");
  });

  await step("Kwetu Shop accepte à la place de la boutique : elle est prévenue", async () => {
    const other = await delivered();
    const opened = await report(other, []);
    assert.equal(opened.status, 201, opened.data.error);
    const id = opened.data.issue.id as string;
    const list = await admin.raw("GET", "/api/admin/order-issues?status=open");
    const row = list.data.issues.find((issue: { id: string }) => issue.id === id);
    assert.equal(row.returnState, "NONE");
    assert.equal((await act(admin, other, id, "authorize_return")).status, 200);
    assert.equal(await told(seller.id, "SHOP_ITEM_RETURN_AUTHORIZED", id), 1);
    assert.equal(await told(buyer.id, "BUYER_ITEM_RETURN_AUTHORIZED", id), 1);
    const thread = await seller.raw("GET", `/api/conversations/${opened.data.conversationId}`);
    assert.equal(thread.data.openIssues.find((issue: { id: string }) => issue.id === id).returnState, "AUTHORIZED");
    assert.equal((await act(seller, other, id, "reject")).status, 200, "la boutique peut toujours refuser");
  });

  await step("ancien client sans photos : le signalement marche comme avant", async () => {
    const old = await delivered();
    const res = await buyer.raw("POST", `/api/orders/${old}/issues`, { type: "WRONG_SIZE", description: "Taille trop petite" });
    assert.equal(res.status, 201, res.data.error);
    const closed = await act(seller, old, res.data.issue.id, "resolve");
    assert.equal(closed.status, 200, closed.data.error);
  });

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
