/**
 * Un like va au centre d'activité, pas dans la messagerie ; les anciens
 * « messages de like » ne sont plus affichés ni comptés. Base de TEST.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-likes-messages-api.ts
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
  const tag = `lik-${Date.now().toString(36)}`;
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
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = (await response.json().catch(() => ({}))) as any;
      assert.ok(response.ok, `${method} ${path} : ${response.status} ${data?.error ?? ""}`);
      return data;
    };
    return { id: user.id, call };
  }

  console.log(`Likes et messagerie — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const seller = await mkUser("seller");
  const fan = await mkUser("fan");
  const old = await mkUser("old");

  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} sac`, priceCents: 500, category: "mode", images: [] },
  });

  const threads = async (who: typeof seller) =>
    ((await who.call("GET", "/api/conversations")).conversations as {
      id: string;
      shop: { id: string };
      unreadCount: number;
      messages: { body: string }[];
    }[]).filter((c) => c.shop.id === shop.id);
  const likeNotices = async () =>
    ((await seller.call("GET", "/api/notices")).notices as { title: string; body: string }[]).filter(
      (n) => n.title === "Nouveau like" && n.body.includes(product.title),
    );

  await step("un like : un avis dans l'activité, aucune conversation", async () => {
    const res = await fan.call("POST", `/api/products/${product.id}/like`);
    assert.equal(res.liked, true);
    assert.equal(res.likesCount, 1);
    assert.equal((await likeNotices()).length, 1);
    assert.equal((await threads(seller)).length, 0);
    assert.equal(await prisma.conversation.count({ where: { shopId: shop.id } }), 0);
  });

  await step("retirer puis remettre le like ne répète pas l'avis", async () => {
    await fan.call("DELETE", `/api/products/${product.id}/like`);
    await fan.call("POST", `/api/products/${product.id}/like`);
    assert.equal((await likeNotices()).length, 1);
  });

  await step("aimer son propre article ne notifie pas", async () => {
    const res = await seller.call("POST", `/api/products/${product.id}/like`);
    assert.equal(res.notified, false);
    assert.equal((await likeNotices()).length, 1);
  });

  const thread = await prisma.conversation.create({ data: { buyerId: old.id, shopId: shop.id } });
  await prisma.message.create({
    data: {
      conversationId: thread.id,
      senderId: old.id,
      body: "❤️ Nouveau like Kwetu Shop",
      kind: `product_like:${product.id}`,
    },
  });

  await step("conversation faite d'un ancien like seul : cachée, mais conservée", async () => {
    assert.equal((await threads(seller)).length, 0);
    assert.equal((await threads(old)).length, 0);
    assert.equal(await prisma.message.count({ where: { conversationId: thread.id } }), 1);
  });

  await step("avec un vrai message : visible, l'ancien like ni affiché ni compté", async () => {
    await old.call("POST", "/api/conversations", { shopId: shop.id, message: "Toujours disponible ?" });
    const [row] = await threads(seller);
    assert.ok(row, "conversation absente");
    assert.equal(row.unreadCount, 1);
    assert.equal(row.messages[0]?.body, "Toujours disponible ?");
    const opened = await seller.call("GET", `/api/conversations/${thread.id}`);
    assert.deepEqual(
      (opened.messages as { body: string }[]).map((m) => m.body),
      ["Toujours disponible ?"],
    );
  });

  await step("pastille de l'icône : un ancien like non lu ne compte pas", async () => {
    const { unreadBadges } = await import("../src/lib/notify/engine");
    const badge = async () => (await unreadBadges([seller.id]))(seller.id);
    // Le vrai message a été lu à l'étape précédente ; il ne reste que l'ancien like.
    await prisma.message.updateMany({
      where: { conversationId: thread.id, kind: { startsWith: "product_like:" } },
      data: { readAt: null },
    });
    assert.equal(await badge(), 0);
    await old.call("POST", `/api/conversations/${thread.id}`, { body: "Et en rouge ?" });
    assert.equal(await badge(), 1);
  });

  await step("lecture par l'équipe Kwetu Shop : toujours non lu pour la boutique", async () => {
    const { ensureSystemOrganization } = await import("../src/lib/system-org");
    const system = await ensureSystemOrganization();
    const team = await mkUser("team");
    await prisma.member.deleteMany({ where: { userId: team.id, organizationId: system.id } });
    await prisma.member.create({
      data: { id: `${tag}-m`, userId: team.id, organizationId: system.id, role: "admin", createdAt: new Date() },
    });
    assert.equal((await threads(team))[0]?.unreadCount, 0, "pas adressé à l'équipe");
    await team.call("GET", `/api/conversations/${thread.id}`);
    assert.equal((await threads(seller))[0]?.unreadCount, 1, "la boutique doit encore le voir non lu");
    await seller.call("GET", `/api/conversations/${thread.id}`);
    assert.equal((await threads(seller))[0]?.unreadCount, 0);
  });

  await step("la conversation suit le dernier article demandé à la boutique", async () => {
    const robe = await prisma.product.create({
      data: { shopId: shop.id, title: `${tag} robe`, priceCents: 900, category: "mode", images: [] },
    });
    const titleOf = async () =>
      ((await old.call("GET", "/api/conversations")).conversations as { id: string; product: { title: string } | null }[])
        .find((c) => c.id === thread.id)?.product?.title;
    await old.call("POST", "/api/conversations", { shopId: shop.id, productId: product.id, message: "Le sac ?" });
    assert.equal(await titleOf(), product.title);
    await old.call("POST", "/api/conversations", { shopId: shop.id, productId: robe.id, message: "La robe ?" });
    assert.equal(await titleOf(), robe.title);
    // Article d'une autre boutique ou inconnu : ignoré, la conversation s'ouvre quand même.
    await old.call("POST", "/api/conversations", { shopId: shop.id, productId: "inconnu", message: "Bonjour" });
    assert.equal(await titleOf(), robe.title);
  });

  await step("une conversation ouverte sans message reste visible", async () => {
    await fan.call("POST", "/api/conversations", { shopId: shop.id });
    assert.equal((await threads(fan)).length, 1);
  });

  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
