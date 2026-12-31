/**
 * Options (phase 5) — accompagnements, suppléments, instructions du client.
 * Vraies routes de l'API (création, fiche, modification, liste vendeur,
 * panier, paiement du panier avec code PIN) appelées sans serveur, puis
 * achat direct, annulation, prix figé (ShipDeal) et rôle « stock », sur une
 * base de TEST.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-options.ts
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
// Code PIN hors serveur : un secret jetable, propre à ce test.
process.env.WALLET_PIN_PEPPER ||= randomBytes(32).toString("hex");

// ─── Next hors serveur : en-têtes de la requête en cours, cache sans effet ──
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
  const { createPin } = await import("../src/lib/security/wallet-pin/pin");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const cart = await import("../src/app/api/cart/route");
  const cartCheckout = await import("../src/app/api/cart/checkout/route");
  const challenge = await import("../src/app/api/wallet/challenge/route");
  const invoice = await import("../src/app/api/checkouts/[id]/route");

  const tag = `opt-${Date.now().toString(36)}`;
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

  // ─── Données : un vendeur, deux acheteurs, un gestionnaire des stocks ──
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents: number) => {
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
    await prisma.session.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    return { user, token };
  };
  const seller = await mkUser("seller", 0);
  const buyer = await mkUser("buyer", 100_000);
  const other = await mkUser("other", 100_000);
  const stocker = await mkUser("stocker", 0);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.user.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: seller.user.id, name: tag, slug: tag, isActive: true },
  });
  await prisma.shopMember.create({
    data: { shopId: shop.id, userId: stocker.user.id, role: "STOCK_MANAGER", status: "ACTIVE", acceptedAt: new Date() },
  });
  const { isAllowedProductMediaUrl } = await import("../src/lib/upload-file.server");
  const media = ["/uploads/products/test.jpg", "/api/media/test.jpg", "/uploads/test.jpg"].find(isAllowedProductMediaUrl);
  assert.ok(media, "aucune adresse de média de test acceptée");

  type Json = Record<string, unknown>;
  type Option = { id: string; name: string; priceCents: number; isAvailable: boolean };
  type Group = { id: string; name: string; required: boolean; minSelect: number; maxSelect: number; options: Option[] };
  type CartLine = {
    id: string;
    productId: string;
    quantity: number;
    optionIds: string[];
    buyerNote: string | null;
    options: { name: string; priceCents: number }[];
    optionsProblem: string | null;
    optionColor: string | null;
    product: { priceCents: number; compareAtCents: number | null; optionGroups?: unknown };
  };
  async function call(
    handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
    {
      method = "GET",
      path = "/",
      body,
      token,
      params = {},
      headers = {},
    }: { method?: string; path?: string; body?: unknown; token?: string; params?: Record<string, string>; headers?: Record<string, string> },
  ) {
    testState.headers = new Headers({
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    });
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: testState.headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handler(req, { params: Promise.resolve(params) });
    return { status: res.status, json: (await res.json()) as Json };
  }
  const sheet = async (id: string, token?: string) =>
    (await call(product.GET, { path: `/api/products/${id}`, token, params: { id } })).json.product as Json;
  const patch = (id: string, body: Json, token = seller.token) =>
    call(product.PATCH as never, { method: "PATCH", path: `/api/products/${id}`, token, body, params: { id } });
  const addToCart = (body: Json, token = buyer.token) =>
    call(cart.POST as never, { method: "POST", path: "/api/cart", token, body });
  const cartLines = async (token = buyer.token) => {
    const res = await call(cart.GET as never, { path: "/api/cart", token });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return { items: res.json.items as CartLine[], totalCents: res.json.totalCents as number };
  };
  const productRow = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });
  const balance = async (userId: string) =>
    (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).balanceCents;
  // Achat direct hors route : le client n'a pas encore de PIN (sinon il le faudrait).
  let direct = buyer.user.id;
  const cancel = (orderId: string) => tx((t) => checkout.cancelOrder(t, direct, orderId));
  const buy = (productId: string, optionIds: string[] | null, extra: Json = {}, opts: Json = {}) =>
    tx((t) =>
      checkout.purchaseProduct(
        t,
        direct,
        productId,
        { fulfillmentType: "PICKUP", contactPhone: "+243810000009", optionIds, ...extra },
        opts,
      ),
    );
  const rejects = async (promise: Promise<unknown>, code: string) => {
    await assert.rejects(promise, (error: unknown) => {
      assert.equal((error as { code?: string }).code, code, String(error));
      return true;
    });
  };

  // Paiement du panier : PIN créé une fois, validation ouverte, puis paiement.
  const PIN = "2580";
  const pinned = new Set<string>();
  const payCart = async (who: { user: { id: string }; token: string }, body: Json) => {
    if (!pinned.has(who.user.id)) {
      await createPin(who.user.id, PIN);
      pinned.add(who.user.id);
    }
    const device = { "x-shipshop-install-id": `test-${who.user.id}` };
    const opened = await call(challenge.POST as never, {
      method: "POST",
      path: "/api/wallet/challenge",
      token: who.token,
      headers: device,
      body: { path: "/api/cart/checkout", body, amounts: [{ currency: "USD", amountCents: 10_000_000 }] },
    });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    return call(cartCheckout.POST as never, {
      method: "POST",
      path: "/api/cart/checkout",
      token: who.token,
      headers: { ...device, "x-payment-challenge": String(opened.json.challengeId), "x-wallet-pin": PIN },
      body,
    });
  };

  const menu = [
    {
      name: "Accompagnement",
      required: true,
      options: [{ name: "Frites" }, { name: "Riz" }, { name: "Plantain", priceCents: 500 }],
    },
    {
      name: "Suppléments",
      maxSelect: 2,
      options: [
        { name: "Fromage", priceCents: 1000 },
        { name: "Œuf", priceCents: 700 },
      ],
    },
  ];
  const newDish = (extra: Json = {}) => ({
    shopId: shop.id,
    title: `${tag} poulet braisé`,
    priceCents: 5000,
    quantity: 20,
    category: "Aliment",
    images: [media],
    status: "ACTIVE",
    optionGroups: menu,
    ...extra,
  });

  console.log(`Options — ${tag}`);

  let dishId = "";
  let groups: Group[] = [];
  const opt = (name: string) => {
    const found = groups.flatMap((group) => group.options).find((option) => option.name === name);
    assert.ok(found, `option ${name} introuvable`);
    return found.id;
  };

  await step("POST /api/products : groupes et options enregistrés dans l'ordre", async () => {
    const res = await call(products.POST as never, { method: "POST", path: "/api/products", token: seller.token, body: newDish() });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    dishId = (res.json.product as Json).id as string;
    const saved = await prisma.productOptionGroup.findMany({
      where: { productId: dishId },
      orderBy: { position: "asc" },
      include: { options: { orderBy: { position: "asc" } } },
    });
    assert.deepEqual(
      saved.map((group) => [group.name, group.required, group.minSelect, group.maxSelect]),
      [
        ["Accompagnement", true, 1, 1],
        ["Suppléments", false, 0, 2],
      ],
    );
    assert.deepEqual(
      saved[0].options.map((option) => [option.name, option.priceCents]),
      [
        ["Frites", 0],
        ["Riz", 0],
        ["Plantain", 500],
      ],
    );
    // Le prix de l'article reste le prix de base.
    assert.equal((await productRow(dishId)).priceCents, 5000);
  });

  await step("POST /api/products : options mal formées refusées, rien de créé", async () => {
    const before = await prisma.product.count({ where: { shopId: shop.id } });
    for (const optionGroups of [
      [{ name: "Sauce", options: [] }],
      [{ name: "Sauce", options: [{ name: "A" }] }, { name: "sauce", options: [{ name: "B" }] }],
      [{ name: "Sauce", maxSelect: 3, options: [{ name: "A" }] }],
      [{ name: "Sauce", options: [{ name: "A", priceCents: -5 }] }],
      "rien",
    ]) {
      const res = await call(products.POST as never, {
        method: "POST",
        path: "/api/products",
        token: seller.token,
        body: newDish({ optionGroups }),
      });
      assert.equal(res.status, 400, JSON.stringify(res.json));
      assert.equal(res.json.code, "OPTIONS_INVALID");
    }
    assert.equal(await prisma.product.count({ where: { shopId: shop.id } }), before);
  });

  await step("GET /api/products/[id] : options visibles par tous, dans l'ordre", async () => {
    const view = await sheet(dishId);
    groups = view.optionGroups as Group[];
    assert.deepEqual(
      groups.map((group) => group.name),
      ["Accompagnement", "Suppléments"],
    );
    assert.deepEqual(
      groups[1].options.map((option) => [option.name, option.priceCents, option.isAvailable]),
      [
        ["Fromage", 1000, true],
        ["Œuf", 700, true],
      ],
    );
  });

  await step("GET /api/products?mine=1 : options dans la liste du vendeur", async () => {
    const res = await call(products.GET as never, { path: `/api/products?mine=1&shopId=${shop.id}`, token: seller.token });
    assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 300));
    const list = (res.json.products ?? res.json.items) as Json[];
    const dish = list.find((p) => p.id === dishId);
    assert.ok(dish, "article absent de la liste");
    assert.equal((dish.optionGroups as Group[]).length, 2);
  });

  await step("Achat direct : choix obligatoire manquant, en trop, inconnu = refusé", async () => {
    await rejects(buy(dishId, null), "OPTION_REQUIRED");
    await rejects(buy(dishId, [opt("Frites"), opt("Riz")]), "OPTION_TOO_MANY");
    await rejects(buy(dishId, [opt("Frites"), "inconnue"]), "OPTION_UNKNOWN");
    assert.equal((await productRow(dishId)).quantity, 20);
    assert.equal(await balance(buyer.user.id), 100_000);
  });

  await step("Achat direct : supplément compté, options et instructions figées sur la commande", async () => {
    const before = await balance(buyer.user.id);
    const r = await buy(dishId, [opt("Fromage"), opt("Plantain")], { buyerNote: "  sans   piment  " });
    assert.equal(r.order.productCents, 5000 + 500 + 1000);
    assert.equal(r.order.optionsCents, 1500);
    assert.equal(r.order.buyerNote, "sans piment");
    assert.deepEqual(
      (r.order.selectedOptions as { name: string; priceCents: number }[]).map((o) => [o.name, o.priceCents]),
      [
        ["Plantain", 500],
        ["Fromage", 1000],
      ],
    );
    assert.equal(await balance(buyer.user.id), before - r.order.totalCents);
    assert.equal((await productRow(dishId)).quantity, 19);
    // Annulation : tout est rendu, supplément compris.
    await cancel(r.order.id);
    assert.equal(await balance(buyer.user.id), before);
    assert.equal((await productRow(dishId)).quantity, 20);
  });

  await step("Prix barré : le supplément s'ajoute aussi au prix d'origine", async () => {
    await prisma.product.update({ where: { id: dishId }, data: { compareAtCents: 6000 } });
    const r = await buy(dishId, [opt("Plantain")]);
    assert.equal(r.order.productCents, 5500);
    assert.equal(r.order.compareAtCents, 6500);
    await cancel(r.order.id);
    await prisma.product.update({ where: { id: dishId }, data: { compareAtCents: null } });
  });

  await step("Prix figé (ShipDeal) ou offre « Je cherche » : sans options ni supplément", async () => {
    const deal = await buy(dishId, null, {}, { productCentsOverride: 4200 });
    assert.equal(deal.order.productCents, 4200);
    assert.equal(deal.order.optionsCents, 0);
    assert.equal(deal.order.selectedOptions, null);
    await cancel(deal.order.id);
    const offer = await buy(dishId, [opt("Fromage")], {}, { skipOptions: true });
    assert.equal(offer.order.productCents, 5000);
    assert.equal(offer.order.selectedOptions, null);
    await cancel(offer.order.id);
  });

  await step("Panier : sans choix obligatoire = 400, le message nomme le groupe", async () => {
    const res = await addToCart({ productId: dishId, quantity: 1 });
    assert.equal(res.status, 400, JSON.stringify(res.json));
    assert.equal(res.json.code, "OPTION_REQUIRED");
    assert.match(String(res.json.error), /Accompagnement/);
    const gone = await addToCart({ productId: dishId, optionIds: [opt("Riz"), "inconnue"] });
    assert.equal(gone.status, 409);
    assert.equal(gone.json.code, "OPTION_UNKNOWN");
  });

  await step("Panier : une ligne par combinaison ; même choix dans un autre ordre = même ligne", async () => {
    let res = await addToCart({ productId: dishId, quantity: 1, optionIds: [opt("Frites")] });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    res = await addToCart({ productId: dishId, quantity: 2, optionIds: [opt("Œuf"), opt("Plantain")], buyerNote: "bien cuit" });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    res = await addToCart({ productId: dishId, quantity: 3, optionIds: [opt("Plantain"), opt("Œuf")] });
    assert.equal(res.status, 200, "même combinaison : ligne mise à jour");
    const { items, totalCents } = await cartLines();
    assert.equal(items.length, 2);
    const plain = items.find((line) => line.options.length === 1)!;
    const rich = items.find((line) => line.options.length === 2)!;
    assert.equal(plain.quantity, 1);
    assert.equal(plain.product.priceCents, 5000);
    assert.equal(rich.quantity, 3);
    assert.equal(rich.product.priceCents, 5000 + 500 + 700);
    // Note gardée quand la requête suivante n'en envoie pas.
    assert.equal(rich.buyerNote, "bien cuit");
    assert.deepEqual(
      rich.options.map((o) => o.name),
      ["Plantain", "Œuf"],
    );
    assert.equal(rich.optionsProblem, null);
    assert.equal(rich.product.optionGroups, undefined, "les groupes ne sortent pas dans le panier");
    assert.equal(totalCents, 5000 + 3 * 6200);
  });

  await step("Panier : stock partagé entre les lignes du même article", async () => {
    await prisma.product.update({ where: { id: dishId }, data: { quantity: 5 } });
    const tooMany = await addToCart({ productId: dishId, quantity: 2, optionIds: [opt("Riz")] });
    assert.equal(tooMany.status, 400, JSON.stringify(tooMany.json));
    const fits = await addToCart({ productId: dishId, quantity: 1, optionIds: [opt("Riz")] });
    assert.equal(fits.status, 201, JSON.stringify(fits.json));
    assert.equal((await cartLines()).items.length, 3);
    await prisma.product.update({ where: { id: dishId }, data: { quantity: 20 } });
  });

  await step("DELETE /api/cart?id= : retire une seule ligne de l'article", async () => {
    const { items } = await cartLines();
    const riz = items.find((line) => line.options.some((o) => o.name === "Riz"))!;
    const res = await call(cart.DELETE as never, { method: "DELETE", path: `/api/cart?id=${riz.id}`, token: buyer.token });
    assert.ok(res.status < 300, JSON.stringify(res.json));
    const after = (await cartLines()).items;
    assert.equal(after.length, 2);
    assert.ok(!after.some((line) => line.id === riz.id));
    // Une ligne d'un autre client n'est pas touchée.
    await addToCart({ productId: dishId, optionIds: [opt("Frites")] }, other.token);
    const theirs = (await cartLines(other.token)).items[0];
    await call(cart.DELETE as never, { method: "DELETE", path: `/api/cart?id=${theirs.id}`, token: buyer.token });
    assert.equal((await cartLines(other.token)).items.length, 1);
  });

  let checkoutId = "";
  await step("Paiement du panier : une commande par unité, supplément et note figés, solde juste", async () => {
    const before = await balance(buyer.user.id);
    const res = await payCart(buyer, { fulfillmentType: "PICKUP", contactPhone: "+243970000001", idempotencyKey: `${tag}-pay-1` });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    checkoutId = String(res.json.checkoutId);
    const ids = (res.json.orders as { id: string }[]).map((o) => o.id);
    assert.equal(ids.length, 4);
    const orders = await prisma.order.findMany({ where: { id: { in: ids } } });
    const rich = orders.filter((o) => o.optionsCents === 1200);
    const plain = orders.filter((o) => o.optionsCents === 0);
    assert.equal(rich.length, 3);
    assert.equal(plain.length, 1);
    assert.ok(rich.every((o) => o.productCents === 6200 && o.buyerNote === "bien cuit"));
    assert.equal(plain[0].productCents, 5000);
    assert.deepEqual(
      (plain[0].selectedOptions as { name: string }[]).map((o) => o.name),
      ["Frites"],
    );
    const paid = orders.reduce((sum, o) => sum + o.totalCents, 0);
    assert.equal(await balance(buyer.user.id), before - paid);
    assert.equal((await productRow(dishId)).quantity, 16);
    assert.equal((await cartLines()).items.length, 0);
  });

  await step("Facture : options et instructions de chaque commande", async () => {
    const res = await call(invoice.GET as never, { path: `/api/checkouts/${checkoutId}`, token: buyer.token, params: { id: checkoutId } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const orders = ((res.json.checkout as Json).shops as { orders: { options: { name: string }[]; buyerNote: string | null }[] }[])[0].orders;
    assert.equal(orders.length, 4);
    assert.ok(orders.some((o) => o.options.map((x) => x.name).join() === "Plantain,Œuf" && o.buyerNote === "bien cuit"));
    assert.ok(orders.some((o) => o.options.map((x) => x.name).join() === "Frites" && o.buyerNote === null));
  });

  await step("Option épuisée après l'ajout : panier signalé, paiement refusé sans débit", async () => {
    await addToCart({ productId: dishId, optionIds: [opt("Plantain")] });
    const current = groups.map((group) => ({
      id: group.id,
      name: group.name,
      required: group.required,
      minSelect: group.minSelect,
      maxSelect: group.maxSelect,
      options: group.options.map((option) => ({ ...option, isAvailable: option.name !== "Plantain" })),
    }));
    const res = await patch(dishId, { optionGroups: current });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    // Mêmes identifiants : rien n'a été recréé.
    assert.deepEqual(
      ((res.json.product as Json).optionGroups as Group[]).flatMap((g) => g.options.map((o) => o.id)),
      groups.flatMap((g) => g.options.map((o) => o.id)),
    );
    const line = (await cartLines()).items[0];
    assert.match(String(line.optionsProblem), /Plantain/);
    const before = await balance(buyer.user.id);
    const paid = await payCart(buyer, { fulfillmentType: "PICKUP", contactPhone: "+243970000001", idempotencyKey: `${tag}-pay-2` });
    assert.equal(paid.status, 409, JSON.stringify(paid.json));
    assert.equal(paid.json.code, "OPTION_UNAVAILABLE");
    assert.equal(await balance(buyer.user.id), before);
    assert.equal((await productRow(dishId)).quantity, 16);
    // Réservée : la ligne se paie de nouveau.
    await patch(dishId, { optionGroups: current.map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, isAvailable: true })) })) });
    assert.equal((await cartLines()).items[0].optionsProblem, null);
    await prisma.cartItem.deleteMany({ where: { userId: buyer.user.id } });
  });

  // Désormais l'acheteur a un PIN : les achats directs passent par l'autre client.
  direct = other.user.id;
  await step("PATCH : option retirée → ligne de panier à revoir ; renommée → gardée", async () => {
    await addToCart({ productId: dishId, optionIds: [opt("Riz")] });
    await addToCart({ productId: dishId, optionIds: [opt("Frites"), opt("Œuf")] });
    const next = [
      {
        id: groups[0].id,
        name: "Accompagnement",
        required: true,
        options: groups[0].options
          .filter((option) => option.name !== "Riz")
          .map((option) => (option.name === "Frites" ? { ...option, name: "Frites maison" } : option)),
      },
      { ...groups[1], name: "Extras" },
    ];
    const res = await patch(dishId, { optionGroups: next });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const saved = (res.json.product as Json).optionGroups as Group[];
    assert.deepEqual(
      saved.map((g) => [g.name, g.options.map((o) => o.name).join()]),
      [
        ["Accompagnement", "Frites maison,Plantain"],
        ["Extras", "Fromage,Œuf"],
      ],
    );
    const { items } = await cartLines();
    const riz = items.find((line) => line.optionIds.includes(opt("Riz")))!;
    const frites = items.find((line) => line.optionIds.includes(opt("Frites")))!;
    assert.ok(riz.optionsProblem, "la ligne au riz devrait être signalée");
    assert.equal(frites.optionsProblem, null);
    assert.deepEqual(
      frites.options.map((o) => o.name),
      ["Frites maison", "Œuf"],
    );
    groups = saved;
    await prisma.cartItem.deleteMany({ where: { userId: buyer.user.id } });
  });

  await step("PATCH : groupe ajouté, optionGroups: [] retire tout, l'article s'achète sans choix", async () => {
    let res = await patch(dishId, {
      optionGroups: [...groups, { name: "Boisson", options: [{ name: "Eau", priceCents: 300 }] }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(((res.json.product as Json).optionGroups as Group[]).length, 3);
    res = await patch(dishId, { optionGroups: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await prisma.productOptionGroup.count({ where: { productId: dishId } }), 0);
    assert.equal(await prisma.productOption.count({ where: { group: { productId: dishId } } }), 0);
    const r = await buy(dishId, null);
    assert.equal(r.order.productCents, 5000);
    await cancel(r.order.id);
  });

  await step("PATCH : options mal formées = 400, rien de changé", async () => {
    await patch(dishId, { optionGroups: menu });
    const before = await prisma.productOption.count({ where: { group: { productId: dishId } } });
    const res = await patch(dishId, { optionGroups: [{ name: "Sauce", maxSelect: 4, options: [{ name: "A" }] }] });
    assert.equal(res.status, 400, JSON.stringify(res.json));
    assert.equal(res.json.code, "OPTIONS_INVALID");
    assert.equal(await prisma.productOption.count({ where: { group: { productId: dishId } } }), before);
  });

  await step("PATCH : devise changée sans renvoyer les suppléments = 409", async () => {
    const res = await patch(dishId, { currency: "CDF" });
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json.code, "OPTION_PRICE");
    assert.equal((await productRow(dishId)).currency, "USD");
  });

  await step("Gestionnaire des stocks : pas de modification des options (403)", async () => {
    const res = await patch(dishId, { optionGroups: [] }, stocker.token);
    assert.equal(res.status, 403, JSON.stringify(res.json));
    assert.equal(res.json.code, "ROLE_STOCK_ONLY");
    assert.ok((await prisma.productOptionGroup.count({ where: { productId: dishId } })) > 0);
    const stock = await patch(dishId, { quantity: 12 }, stocker.token);
    assert.equal(stock.status, 200, JSON.stringify(stock.json));
  });

  await step("Variantes + options : la portion choisie et les suppléments s'additionnent", async () => {
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newDish({
        title: `${tag} pizza`,
        sizes: ["Petite", "Grande"],
        variants: [
          { optionColor: null, optionSize: "Petite", priceCents: 4000, quantity: 1 },
          { optionColor: null, optionSize: "Grande", priceCents: 7000, quantity: 5 },
        ],
        optionGroups: [{ name: "Garniture", maxSelect: 2, options: [{ name: "Olives", priceCents: 300 }, { name: "Jambon", priceCents: 800 }] }],
      }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const pizzaId = (res.json.product as Json).id as string;
    const view = (await sheet(pizzaId)).optionGroups as Group[];
    const olives = view[0].options.find((o) => o.name === "Olives")!.id;
    const jambon = view[0].options.find((o) => o.name === "Jambon")!.id;
    // Petite : 1 en stock, partagé entre ses lignes d'options.
    let added = await addToCart({ productId: pizzaId, optionSize: "Petite", optionIds: [olives] });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    added = await addToCart({ productId: pizzaId, optionSize: "Petite", optionIds: [jambon] });
    assert.equal(added.status, 400, JSON.stringify(added.json));
    added = await addToCart({ productId: pizzaId, optionSize: "Grande", quantity: 2, optionIds: [olives, jambon] });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    const { items } = await cartLines();
    const big = items.find((line) => line.productId === pizzaId && line.quantity === 2)!;
    assert.equal(big.product.priceCents, 7000 + 1100);
    const r = await buy(pizzaId, [jambon], { optionSize: "Grande" });
    assert.equal(r.order.productCents, 7800);
    await prisma.cartItem.deleteMany({ where: { userId: buyer.user.id } });
  });

  await step("Article sans options : panier et achat comme avant", async () => {
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newDish({ title: `${tag} jus`, optionGroups: undefined, priceCents: 1500 }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const juiceId = (res.json.product as Json).id as string;
    assert.deepEqual((await sheet(juiceId)).optionGroups, []);
    let added = await addToCart({ productId: juiceId, quantity: 1 });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    // Ancienne app : même article renvoyé sans rien = même ligne, quantité remplacée.
    added = await addToCart({ productId: juiceId, quantity: 2 });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const { items } = await cartLines();
    assert.equal(items.length, 1);
    assert.equal(items[0].quantity, 2);
    assert.deepEqual(items[0].options, []);
    const r = await buy(juiceId, null);
    assert.equal(r.order.productCents, 1500);
    assert.equal(r.order.selectedOptions, null);
    assert.equal(r.order.buyerNote, null);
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
