/**
 * Équipe par boutique (phase 4) — vraies routes de l'API appelées sans
 * serveur : invitation, acceptation, refus, rôles, retrait, départ, et ce que
 * chaque rôle peut ou ne peut pas faire (catalogue, stock, commandes, argent).
 * Sur une base de TEST.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-shop-team.ts
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import type { Prisma } from "../src/generated/prisma/client";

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

const testState = { headers: new Headers() };
const require = createRequire(import.meta.url);
const stub = (name: string, exports: Record<string, unknown>) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as NodeJS.Module;
};
stub("next/headers", {
  headers: async () => testState.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set() {}, delete() {} }),
});
stub("next/cache", {
  revalidatePath() {},
  revalidateTag() {},
  unstable_cache: (fn: unknown) => fn,
});

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const access = await import("../src/lib/shop-access");
  const team = await import("../src/app/api/shops/[slug]/team/route");
  const teamMember = await import("../src/app/api/shops/[slug]/team/[memberId]/route");
  const invitations = await import("../src/app/api/team-invitations/route");
  const answer = await import("../src/app/api/team-invitations/[id]/route");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const shops = await import("../src/app/api/shops/route");
  const shopBySlug = await import("../src/app/api/shops/[slug]/route");
  const orders = await import("../src/app/api/orders/route");
  const orderById = await import("../src/app/api/orders/[id]/route");
  const cart = await import("../src/app/api/cart/route");

  const tag = `team-${Date.now().toString(36)}`;
  const results: { name: string; ok: boolean; error?: string }[] = [];
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      results.push({ name, ok: false, error: msg });
      console.log(`  ✗ ${name}\n      ${msg}`);
    }
  }
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(fn, { timeout: 30_000, maxWait: 15_000 });

  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents = 0) => {
    phoneSeq += 1;
    const phone = `+24397${String(phoneSeq).padStart(7, "0")}`;
    const user = await prisma.user.create({
      data: { name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, emailVerified: true, phone },
    });
    await prisma.wallet.create({
      data: { userId: user.id, currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents },
    });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3_600_000) } });
    return { user, token, phone };
  };
  const owner = await mkUser("owner");
  const admin = await mkUser("admin");
  const stocker = await mkUser("stock", 50_000);
  const orderer = await mkUser("orders");
  const viewer = await mkUser("viewer");
  const outsider = await mkUser("outsider");
  const buyer = await mkUser("buyer", 100_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: owner.user.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: owner.user.id, name: tag, slug: tag, isActive: true },
  });
  const item = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} sac`, priceCents: 5000, currency: "USD", category: "Mode", quantity: 10, status: "ACTIVE" },
  });
  const draft = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} brouillon`, priceCents: 3000, currency: "USD", category: "Mode", quantity: 2, status: "DRAFT" },
  });

  type Json = Record<string, unknown>;
  async function call(
    handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
    { method = "GET", path = "/", body, token, params = {} }: { method?: string; path?: string; body?: unknown; token?: string; params?: Record<string, string> },
  ) {
    testState.headers = new Headers({
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    });
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: testState.headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handler(req, { params: Promise.resolve(params) });
    return { status: res.status, json: (await res.json()) as Json };
  }
  const invite = (token: string, contact: string, role: string) =>
    call(team.POST as never, { method: "POST", path: `/api/shops/${shop.slug}/team`, token, body: { contact, role }, params: { slug: shop.slug } });
  const teamOf = (token: string) =>
    call(team.GET as never, { path: `/api/shops/${shop.slug}/team`, token, params: { slug: shop.slug } });
  const myInvites = async (token: string) =>
    (await call(invitations.GET as never, { path: "/api/team-invitations", token })).json.invitations as { id: string; role: string; shop: { id: string } }[];
  const respond = (token: string, id: string, action: "accept" | "decline") =>
    call(answer.POST as never, { method: "POST", path: `/api/team-invitations/${id}`, token, body: { action }, params: { id } });
  const patchProduct = (token: string, id: string, body: Json) =>
    call(product.PATCH as never, { method: "PATCH", path: `/api/products/${id}`, token, body, params: { id } });
  const mineIds = async (token: string) => {
    const res = await call(products.GET as never, { path: `/api/products?mine=1&shopId=${shop.id}`, token });
    return ((res.json.products ?? []) as { id: string }[]).map((p) => p.id);
  };
  const memberRow = (userId: string) =>
    prisma.shopMember.findUnique({ where: { shopId_userId: { shopId: shop.id, userId } } });
  const join = async (who: { token: string; phone: string }, role: string, by = owner.token) => {
    const res = await invite(by, who.phone, role);
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const id = (res.json.member as { id: string }).id;
    const done = await respond(who.token, id, "accept");
    assert.equal(done.status, 200, JSON.stringify(done.json));
    return id;
  };

  console.log(`Équipe par boutique — ${tag}`);

  let adminInvite = "";
  await step("Invitation par téléphone : aucun droit tant qu'elle n'est pas acceptée", async () => {
    const res = await invite(owner.token, admin.phone.replace("+243", "+243 "), "ADMIN");
    assert.equal(res.status, 201, JSON.stringify(res.json));
    adminInvite = (res.json.member as { id: string }).id;
    assert.equal((await memberRow(admin.user.id))?.status, "INVITED");
    assert.deepEqual(await mineIds(admin.token), []);
    const edit = await patchProduct(admin.token, item.id, { title: "volé" });
    assert.equal(edit.status, 403);
    const list = await myInvites(admin.token);
    assert.equal(list.length, 1);
    assert.equal(list[0].role, "ADMIN");
  });

  await step("Contact inconnu, invalide, doublon, propriétaire : refusés", async () => {
    const unknown = await invite(owner.token, "+243990000001", "VIEWER");
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.code, "USER_NOT_FOUND");
    const bad = await invite(owner.token, "pas un contact", "VIEWER");
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, "CONTACT_INVALID");
    const twice = await invite(owner.token, admin.phone, "VIEWER");
    assert.equal(twice.status, 409);
    assert.equal(twice.json.code, "ALREADY_INVITED");
    const self = await invite(owner.token, owner.phone, "VIEWER");
    assert.equal(self.status, 400);
    const role = await invite(owner.token, viewer.phone, "OWNER");
    assert.equal(role.status, 400);
  });

  await step("Un inconnu ne voit pas l'équipe et ne répond pas à l'invitation d'un autre", async () => {
    assert.equal((await teamOf(outsider.token)).status, 403);
    assert.equal((await invite(outsider.token, viewer.phone, "VIEWER")).status, 403);
    const steal = await respond(outsider.token, adminInvite, "accept");
    assert.equal(steal.status, 404);
    assert.equal((await memberRow(admin.user.id))?.status, "INVITED");
  });

  await step("Acceptation : rôle actif, journal tenu, le propriétaire voit l'équipe", async () => {
    const res = await respond(admin.token, adminInvite, "accept");
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = await memberRow(admin.user.id);
    assert.equal(row?.status, "ACTIVE");
    assert.ok(row?.acceptedAt);
    assert.equal((await respond(admin.token, adminInvite, "accept")).status, 409);
    const list = await teamOf(owner.token);
    assert.equal(list.status, 200);
    const members = list.json.members as { userId: string; role: string; contact: string | null }[];
    assert.equal(members.length, 1);
    assert.equal(members[0].role, "ADMIN");
    assert.ok(!String(members[0].contact).includes(admin.phone.slice(5, 9)), "contact non masqué");
    const actions = (list.json.events as { action: string }[]).map((e) => e.action);
    assert.deepEqual(actions.slice(0, 2), ["ACCEPTED", "INVITED"]);
  });

  await step("Administrateur : invite un gestionnaire, jamais un autre administrateur", async () => {
    const other = await invite(admin.token, viewer.phone, "ADMIN");
    assert.equal(other.status, 403);
    assert.equal(other.json.code, "ROLE_FORBIDDEN");
    await join(stocker, "STOCK_MANAGER", admin.token);
    await join(orderer, "ORDER_MANAGER");
    await join(viewer, "VIEWER");
    assert.equal((await teamOf(admin.token)).status, 200);
    assert.equal((await teamOf(viewer.token)).status, 403);
  });

  await step("Invitation par e-mail, puis refus : la ligne disparaît, le refus reste au journal", async () => {
    const res = await invite(owner.token, outsider.user.email.toUpperCase(), "VIEWER");
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const id = (res.json.member as { id: string }).id;
    assert.equal((await respond(outsider.token, id, "decline")).status, 200);
    assert.equal(await memberRow(outsider.user.id), null);
    assert.equal(await prisma.shopMemberEvent.count({ where: { shopId: shop.id, action: "DECLINED" } }), 1);
  });

  await step("Gestionnaire des stocks : change le stock, rien d'autre", async () => {
    const ok = await patchProduct(stocker.token, item.id, { quantity: 7 });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: item.id } })).quantity, 7);
    for (const body of [{ title: `${tag} renommé` }, { priceCents: 100 }, { quantity: 3, priceCents: 9000 }, { status: "HIDDEN" }]) {
      const res = await patchProduct(stocker.token, item.id, body);
      assert.equal(res.status, 403, JSON.stringify(body));
      assert.equal(res.json.code, "ROLE_STOCK_ONLY");
    }
    const del = await call(product.DELETE as never, { method: "DELETE", path: `/api/products/${draft.id}`, token: stocker.token, params: { id: draft.id } });
    assert.equal(del.status, 403);
    const created = await call(products.POST as never, {
      method: "POST", path: "/api/products", token: stocker.token,
      body: { shopId: shop.id, title: `${tag} nouveau`, priceCents: 1000, category: "Mode", images: [], status: "DRAFT" },
    });
    assert.equal(created.status, 403);
    // Il voit le catalogue, brouillons compris.
    assert.deepEqual(new Set(await mineIds(stocker.token)), new Set([item.id, draft.id]));
  });

  await step("Administrateur : modifie le catalogue ; argent et réglages restent au propriétaire", async () => {
    const res = await patchProduct(admin.token, item.id, { title: `${tag} sac cuir`, priceCents: 5500 });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    // Fiche : il gère l'article, mais ShopBoost (payé par le propriétaire) n'est pas pour lui.
    const sheet = await call(product.GET as never, { path: `/api/products/${item.id}`, token: admin.token, params: { id: item.id } });
    assert.equal((sheet.json.product as Json).canManage, true);
    assert.equal((sheet.json.product as Json).canBoost, false);
    assert.equal((sheet.json.product as Json).canPromo, true);
    const mine = await call(product.GET as never, { path: `/api/products/${item.id}`, token: owner.token, params: { id: item.id } });
    assert.equal((mine.json.product as Json).canBoost, true);
    const settings = await call(shopBySlug.PATCH as never, {
      method: "PATCH", path: `/api/shops/${shop.slug}`, token: admin.token, body: { description: "volé" }, params: { slug: shop.slug },
    });
    assert.equal(settings.status, 403);
    assert.equal((await access.assertCanManageShop(admin.user.id, shop.id)).ok, false);
    assert.equal((await access.assertCanManageShop(owner.user.id, shop.id)).ok, true);
  });

  let orderId = "";
  await step("Commandes : le gestionnaire les voit, sans commission ; la consultation voit les montants", async () => {
    const bought = await tx((t) =>
      checkout.purchaseProduct(t, buyer.user.id, item.id, { fulfillmentType: "PICKUP", contactPhone: "+243810000009" }),
    );
    orderId = bought.order.id;
    const asOrders = await call(orders.GET as never, { path: `/api/orders?shopId=${shop.id}`, token: orderer.token });
    assert.equal(asOrders.status, 200, JSON.stringify(asOrders.json));
    const row = (asOrders.json.orders as Json[]).find((o) => o.id === orderId)!;
    assert.ok(row, "commande absente");
    assert.equal(row.settlement, null);
    assert.equal(row.saleFeeCents, undefined);
    const asViewer = await call(orders.GET as never, { path: `/api/orders?shopId=${shop.id}`, token: viewer.token });
    const seen = (asViewer.json.orders as Json[]).find((o) => o.id === orderId)!;
    assert.notEqual(seen.settlement, null);
    const all = await call(orders.GET as never, { path: "/api/orders?shopId=all", token: orderer.token });
    assert.equal(all.status, 200);
    assert.equal(((all.json.orders as Json[]).find((o) => o.id === orderId) as Json).settlement, null);
    const one = await call(orderById.GET as never, { path: `/api/orders/${orderId}`, token: orderer.token, params: { id: orderId } });
    assert.equal(one.status, 200);
    assert.equal((await call(orders.GET as never, { path: `/api/orders?shopId=${shop.id}`, token: stocker.token })).status, 403);
    assert.equal((await call(orderById.GET as never, { path: `/api/orders/${orderId}`, token: outsider.token, params: { id: orderId } })).status, 404);
  });

  await step("Permissions des commandes : gérer oui, annuler non pour le gestionnaire des commandes", async () => {
    assert.equal(await access.canStaffShop(orderer.user.id, shop.id, "orders.manage"), true);
    assert.equal(await access.canStaffShop(orderer.user.id, shop.id, "orders.cancel"), false);
    assert.equal(await access.canStaffShop(viewer.user.id, shop.id, "orders.manage"), false);
    assert.equal(await access.canStaffShop(admin.user.id, shop.id, "orders.cancel"), true);
    // Sans permission donnée : propriétaire seulement, comme avant les équipes.
    assert.equal(await access.canStaffShop(admin.user.id, shop.id), false);
  });

  await step("« Mes boutiques » : seulement avec team=1, avec le rôle et sans l'e-mail du propriétaire", async () => {
    const plain = await call(shops.GET as never, { path: "/api/shops?mine=1", token: viewer.token });
    assert.equal((plain.json.shops as Json[]).length, 0);
    assert.equal(plain.json.mainShopId, null);
    const withTeam = await call(shops.GET as never, { path: "/api/shops?mine=1&team=1", token: viewer.token });
    const listed = (withTeam.json.shops as Json[]).find((s) => s.id === shop.id)!;
    assert.ok(listed, "boutique d'équipe absente");
    assert.equal(listed.myRole, "VIEWER");
    assert.deepEqual(listed.permissions, ["catalog.read", "orders.read", "sales.read"]);
    assert.equal((listed.owner as Json).email, undefined);
    assert.equal(withTeam.json.mainShopId, null);
    const asOwner = await call(shops.GET as never, { path: "/api/shops?mine=1&team=1", token: owner.token });
    const mine = (asOwner.json.shops as Json[]).find((s) => s.id === shop.id)!;
    assert.equal(mine.myRole, "OWNER");
    assert.ok((mine.owner as Json).email);
  });

  await step("Un équipier n'achète pas dans sa boutique (panier et paiement)", async () => {
    await assert.rejects(
      tx((t) => checkout.purchaseProduct(t, stocker.user.id, item.id, { fulfillmentType: "PICKUP", contactPhone: "+243810000009" })),
      /équipe de cette boutique/,
    );
    const added = await call(cart.POST as never, { method: "POST", path: "/api/cart", token: stocker.token, body: { productId: item.id } });
    assert.equal(added.status, 400);
    assert.equal(added.json.code, "OWN_PRODUCT");
    const sheet = await call(product.GET as never, { path: `/api/products/${item.id}`, token: stocker.token, params: { id: item.id } });
    assert.equal((sheet.json.product as Json).own, true);
    const forBuyer = await call(product.GET as never, { path: `/api/products/${item.id}`, token: buyer.token, params: { id: item.id } });
    assert.equal((forBuyer.json.product as Json).own, false);
  });

  await step("Changement de rôle : effet immédiat ; ni sur soi, ni sur un administrateur par un administrateur", async () => {
    const stockRow = (await memberRow(stocker.user.id))!;
    const res = await call(teamMember.PATCH as never, {
      method: "PATCH", path: `/api/shops/${shop.slug}/team/${stockRow.id}`, token: owner.token,
      body: { role: "ORDER_MANAGER" }, params: { slug: shop.slug, memberId: stockRow.id },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal((await patchProduct(stocker.token, item.id, { quantity: 5 })).status, 403);
    const adminRow = (await memberRow(admin.user.id))!;
    const selfChange = await call(teamMember.PATCH as never, {
      method: "PATCH", path: "/", token: admin.token, body: { role: "VIEWER" }, params: { slug: shop.slug, memberId: adminRow.id },
    });
    assert.equal(selfChange.status, 403);
    const promote = await call(teamMember.PATCH as never, {
      method: "PATCH", path: "/", token: admin.token, body: { role: "ADMIN" }, params: { slug: shop.slug, memberId: stockRow.id },
    });
    assert.equal(promote.status, 403);
    const event = await prisma.shopMemberEvent.findFirst({ where: { shopId: shop.id, action: "ROLE_CHANGED" } });
    assert.equal(event?.previousRole, "STOCK_MANAGER");
    assert.equal(event?.role, "ORDER_MANAGER");
  });

  await step("Retrait par le propriétaire, départ volontaire : plus aucun accès", async () => {
    const viewRow = (await memberRow(viewer.user.id))!;
    const removed = await call(teamMember.DELETE as never, {
      method: "DELETE", path: "/", token: owner.token, params: { slug: shop.slug, memberId: viewRow.id },
    });
    assert.equal(removed.status, 200, JSON.stringify(removed.json));
    assert.deepEqual(await mineIds(viewer.token), []);
    assert.equal((await call(orders.GET as never, { path: `/api/orders?shopId=${shop.id}`, token: viewer.token })).status, 403);
    // Quitter sans connaître sa ligne (« me »), boutique donnée par son identifiant.
    const left = await call(teamMember.DELETE as never, {
      method: "DELETE", path: "/", token: orderer.token, params: { slug: shop.id, memberId: "me" },
    });
    assert.equal(left.status, 200, JSON.stringify(left.json));
    assert.equal(left.json.action, "LEFT");
    assert.equal(await access.canStaffShop(orderer.user.id, shop.id, "orders.read"), false);
    const again = await call(teamMember.DELETE as never, {
      method: "DELETE", path: "/", token: orderer.token, params: { slug: shop.slug, memberId: "me" },
    });
    assert.equal(again.status, 404);
    // Un administrateur ne retire pas l'autre administrateur… ni le propriétaire n'est retirable (pas une ligne).
    const adminRow = (await memberRow(admin.user.id))!;
    const byAdmin = await call(teamMember.DELETE as never, {
      method: "DELETE", path: "/", token: (await mkAdmin2()).token, params: { slug: shop.slug, memberId: adminRow.id },
    });
    assert.equal(byAdmin.status, 403);
  });

  async function mkAdmin2() {
    const second = await mkUser(`admin2-${Math.random().toString(36).slice(2, 6)}`);
    await join(second, "ADMIN");
    return second;
  }

  await step("Limite : 10 invitations en attente au plus", async () => {
    for (let i = 0; i < 10; i += 1) {
      const extra = await mkUser(`wait${i}`);
      const res = await invite(owner.token, extra.phone, "VIEWER");
      if (res.status !== 201) {
        assert.equal(res.json.code, "TOO_MANY_PENDING", JSON.stringify(res.json));
        return;
      }
    }
    const last = await mkUser("waitlast");
    const res = await invite(owner.token, last.phone, "VIEWER");
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "TOO_MANY_PENDING");
  });

  await step("Commande annulée par l'administrateur : remboursement normal", async () => {
    await tx((t) => checkout.cancelOrderByVendor(t, admin.user.id, orderId, "LOGISTICS"));
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    assert.ok(order.status === "CANCELLED" || order.status === "REFUNDED", order.status);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} réussis`);
  await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
