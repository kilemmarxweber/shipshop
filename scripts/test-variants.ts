/**
 * Variantes (phase 3) — prix, stock et référence par couleur × taille.
 * Vraies routes de l'API (création, fiche, modification, liste vendeur,
 * panier) appelées sans serveur, puis achat, annulation, réduction et deux
 * achats simultanés de la dernière unité, sur une base de TEST.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-variants.ts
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
  const grant = await import("../src/lib/shiprewards/grant");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const cart = await import("../src/app/api/cart/route");

  const tag = `vart-${Date.now().toString(36)}`;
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

  // ─── Données : un vendeur et deux acheteurs, une boutique ouverte ──────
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
  const rival = await mkUser("rival", 100_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.user.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: seller.user.id, name: tag, slug: tag, isActive: true },
  });
  const { isAllowedProductMediaUrl } = await import("../src/lib/upload-file.server");
  const media = ["/uploads/products/test.jpg", "/api/media/test.jpg", "/uploads/test.jpg"].find(isAllowedProductMediaUrl);
  assert.ok(media, "aucune adresse de média de test acceptée");

  type Json = Record<string, unknown>;
  type Variant = { optionColor: string | null; optionSize: string | null; variantKey: string; priceCents: number; compareAtCents: number | null; quantity: number; sku?: string | null; listPriceCents?: number };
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
  const sheet = async (id: string, token?: string) =>
    (await call(product.GET, { path: `/api/products/${id}`, token, params: { id } })).json.product as Json;
  const patch = (id: string, body: Json) =>
    call(product.PATCH as never, { method: "PATCH", path: `/api/products/${id}`, token: seller.token, body, params: { id } });
  const addToCart = (body: Json, token = buyer.token) =>
    call(cart.POST as never, { method: "POST", path: "/api/cart", token, body });
  const rows = (productId: string) =>
    prisma.productVariant.findMany({ where: { productId }, orderBy: { variantKey: "asc" } });
  const variantStock = async (productId: string, key: string) =>
    (await prisma.productVariant.findUniqueOrThrow({ where: { productId_variantKey: { productId, variantKey: key } } })).quantity;
  const productRow = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });
  const buy = (productId: string, color: string | null, size: string | null, who = buyer.user.id) =>
    tx((t) =>
      checkout.purchaseProduct(t, who, productId, {
        fulfillmentType: "PICKUP",
        contactPhone: "+243810000009",
        optionColor: color,
        optionSize: size,
      }),
    );

  const teeVariants = [
    { optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 2, sku: "TS-N-M" },
    { optionColor: "Noir", optionSize: "XL", priceCents: 1400, quantity: 1 },
    { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 0 },
  ];
  const newTee = (extra: Json = {}) => ({
    shopId: shop.id,
    title: `${tag} t-shirt`,
    priceCents: 9900,
    quantity: 50,
    category: "Mode",
    images: [media],
    colors: ["Noir", "Rouge"],
    sizes: ["M", "XL"],
    status: "ACTIVE",
    variants: teeVariants,
    ...extra,
  });

  console.log(`Variantes — ${tag}`);

  let teeId = "";
  await step("POST /api/products : stock = somme, prix = plus petit, variantes enregistrées", async () => {
    const res = await call(products.POST as never, { method: "POST", path: "/api/products", token: seller.token, body: newTee() });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    teeId = (res.json.product as Json).id as string;
    const row = await productRow(teeId);
    assert.equal(row.quantity, 3);
    assert.equal(row.priceCents, 1000);
    const saved = await rows(teeId);
    assert.deepEqual(saved.map((v) => [v.variantKey, v.priceCents, v.quantity, v.sku]), [
      ["noir|m", 1000, 2, "TS-N-M"],
      ["noir|xl", 1400, 1, null],
      ["rouge|m", 1200, 0, null],
    ]);
  });

  await step("POST /api/products : variantes refusées (stock total 0, couleur inconnue, doublon)", async () => {
    const zero = await call(products.POST as never, {
      method: "POST", path: "/api/products", token: seller.token,
      body: newTee({ variants: teeVariants.map((v) => ({ ...v, quantity: 0 })) }),
    });
    assert.equal(zero.status, 400);
    assert.equal(zero.json.code, "VARIANT_STOCK");
    const unknown = await call(products.POST as never, {
      method: "POST", path: "/api/products", token: seller.token,
      body: newTee({ variants: [{ optionColor: "Vert", optionSize: "M", priceCents: 1000, quantity: 1 }] }),
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.json.code, "VARIANTS_INVALID");
    const twice = await call(products.POST as never, {
      method: "POST", path: "/api/products", token: seller.token,
      body: newTee({ variants: [teeVariants[0], { ...teeVariants[0], optionColor: "noir" }] }),
    });
    assert.equal(twice.status, 400);
    assert.equal(twice.json.code, "VARIANTS_INVALID");
  });

  let plainId = "";
  await step("POST /api/products : sans variantes, rien ne change", async () => {
    const res = await call(products.POST as never, {
      method: "POST", path: "/api/products", token: seller.token,
      body: newTee({ title: `${tag} simple`, variants: undefined, priceCents: 2500, quantity: 4 }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    plainId = (res.json.product as Json).id as string;
    const row = await productRow(plainId);
    assert.equal(row.quantity, 4);
    assert.equal(row.priceCents, 2500);
    assert.equal((await rows(plainId)).length, 0);
    assert.deepEqual((await sheet(plainId)).variants, []);
  });

  await step("GET fiche : variantes rangées comme le catalogue ; référence pour le vendeur seulement", async () => {
    const mine = await sheet(teeId, seller.token);
    const list = mine.variants as Variant[];
    assert.deepEqual(list.map((v) => v.variantKey), ["noir|m", "noir|xl", "rouge|m"]);
    assert.equal(list[0].sku, "TS-N-M");
    assert.equal(list[0].listPriceCents, 1000);
    const theirs = (await sheet(teeId, buyer.token)).variants as Variant[];
    assert.equal(theirs[0].sku, undefined);
    assert.equal(theirs[0].listPriceCents, undefined);
    assert.equal(theirs[1].priceCents, 1400);
    const anonymous = (await sheet(teeId)).variants as Variant[];
    assert.equal(anonymous.length, 3);
    assert.equal(anonymous[0].sku, undefined);
  });

  await step("GET /api/products?mine=1 : variantes dans la liste du vendeur", async () => {
    const res = await call(products.GET as never, { path: `/api/products?mine=1&shopId=${shop.id}`, token: seller.token });
    assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 300));
    const list = (res.json.products ?? res.json.items) as Json[];
    const tee = list.find((p) => p.id === teeId);
    assert.ok(tee, "article absent de la liste");
    assert.equal((tee.variants as Variant[]).length, 3);
  });

  await step("PATCH : stock ou prix global sur un article à variantes = 409 ; même valeur acceptée", async () => {
    const stock = await patch(teeId, { quantity: 10 });
    assert.equal(stock.status, 409);
    assert.equal(stock.json.code, "VARIANT_STOCK");
    const price = await patch(teeId, { priceCents: 500 });
    assert.equal(price.status, 409);
    assert.equal(price.json.code, "VARIANT_PRICE");
    const currency = await patch(teeId, { currency: "CDF" });
    assert.equal(currency.status, 409);
    // Ancienne application : renvoie le même stock et le même prix avec le titre.
    const same = await patch(teeId, { title: `${tag} t-shirt coton`, quantity: 3, priceCents: 1000 });
    assert.equal(same.status, 200, JSON.stringify(same.json));
    assert.equal((await productRow(teeId)).title, `${tag} t-shirt coton`);
  });

  await step("PATCH variants : stock et prix recalculés, la réponse les renvoie", async () => {
    const res = await patch(teeId, {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1100, quantity: 2, sku: "TS-N-M" },
        { optionColor: "Noir", optionSize: "XL", priceCents: 1400, quantity: 1 },
        { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 4 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = await productRow(teeId);
    assert.equal(row.quantity, 7);
    assert.equal(row.priceCents, 1100);
    assert.equal(((res.json.product as Json).variants as Variant[]).length, 3);
    const history = await prisma.productPriceHistory.findMany({ where: { productId: teeId } });
    assert.ok(history.some((h) => h.priceCents === 1100), "historique de prix non tenu");
  });

  await step("POST /api/cart : variante obligatoire, variante épuisée refusée, stock par variante", async () => {
    const none = await addToCart({ productId: teeId });
    assert.equal(none.status, 400);
    assert.equal(none.json.code, "VARIANT_REQUIRED");
    const half = await addToCart({ productId: teeId, optionColor: "Noir" });
    assert.equal(half.status, 400);
    assert.equal(half.json.code, "VARIANT_REQUIRED");
    await prisma.productVariant.update({
      where: { productId_variantKey: { productId: teeId, variantKey: "noir|xl" } },
      data: { quantity: 0 },
    });
    const soldOut = await addToCart({ productId: teeId, optionColor: "Noir", optionSize: "XL" });
    assert.equal(soldOut.status, 400);
    assert.equal(soldOut.json.code, "VARIANT_SOLD_OUT");
    await prisma.productVariant.update({
      where: { productId_variantKey: { productId: teeId, variantKey: "noir|xl" } },
      data: { quantity: 1 },
    });
    // 3 « Rouge M » : la ligne « Noir M » ne prend pas sur ce stock.
    const red = await addToCart({ productId: teeId, optionColor: "rouge", optionSize: "m", quantity: 3 });
    assert.equal(red.status, 201, JSON.stringify(red.json));
    const black = await addToCart({ productId: teeId, optionColor: "Noir", optionSize: "M", quantity: 2 });
    assert.equal(black.status, 201, JSON.stringify(black.json));
    const tooMany = await addToCart({ productId: teeId, optionColor: "Noir", optionSize: "M", quantity: 3 });
    assert.equal(tooMany.status, 400);
  });

  await step("GET /api/cart : prix et stock de chaque variante, total juste", async () => {
    const res = await call(cart.GET as never, { path: "/api/cart", token: buyer.token });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const items = res.json.items as { optionColor: string; optionSize: string; quantity: number; product: { priceCents: number; stockRemaining: number; variants?: unknown } }[];
    const red = items.find((i) => i.optionColor === "Rouge")!;
    const black = items.find((i) => i.optionColor === "Noir")!;
    assert.equal(red.product.priceCents, 1200);
    assert.equal(red.product.stockRemaining, 4);
    assert.equal(black.product.priceCents, 1100);
    assert.equal(black.product.stockRemaining, 2);
    assert.equal(red.product.variants, undefined, "les variantes ne doivent pas sortir dans le panier");
    assert.equal(res.json.totalCents, 3 * 1200 + 2 * 1100);
  });

  await step("GET /api/cart : stock de la variante baissé → ligne ramenée ; variante supprimée → ligne retirée", async () => {
    await prisma.productVariant.update({
      where: { productId_variantKey: { productId: teeId, variantKey: "rouge|m" } },
      data: { quantity: 1 },
    });
    let res = await call(cart.GET as never, { path: "/api/cart", token: buyer.token });
    let items = res.json.items as { optionColor: string; quantity: number }[];
    assert.equal(items.find((i) => i.optionColor === "Rouge")!.quantity, 1);
    await prisma.productVariant.delete({ where: { productId_variantKey: { productId: teeId, variantKey: "rouge|m" } } });
    res = await call(cart.GET as never, { path: "/api/cart", token: buyer.token });
    items = res.json.items as { optionColor: string; quantity: number }[];
    assert.equal(items.filter((i) => i.optionColor === "Rouge").length, 0);
    assert.equal(items.filter((i) => i.optionColor === "Noir").length, 1);
    // Remise en état pour la suite (somme des stocks = stock de l'article).
    await prisma.productVariant.create({
      data: { productId: teeId, optionColor: "Rouge", optionSize: "M", variantKey: "rouge|m", priceCents: 1200, quantity: 4 },
    });
    await prisma.product.update({ where: { id: teeId }, data: { quantity: 7 } });
    await prisma.cartItem.deleteMany({ where: { userId: buyer.user.id } });
  });

  let orderId = "";
  await step("Achat : prix de la variante, stock retiré sur la variante et sur l'article", async () => {
    const r = await buy(teeId, "Noir", "XL");
    orderId = r.order.id;
    assert.equal(r.order.productCents, 1400);
    assert.equal(r.order.optionColor, "Noir");
    assert.equal(r.order.optionSize, "XL");
    assert.equal(await variantStock(teeId, "noir|xl"), 0);
    assert.equal((await productRow(teeId)).quantity, 6);
  });

  await step("Achat refusé : sans variante, variante épuisée, variante inconnue — rien ne bouge", async () => {
    await assert.rejects(buy(teeId, null, null), /couleur et une taille/);
    await assert.rejects(buy(teeId, "Noir", "XL"), /plus disponible/);
    await assert.rejects(buy(teeId, "Rouge", "XL"), /couleur et une taille/);
    assert.equal((await productRow(teeId)).quantity, 6);
    assert.equal(await prisma.order.count({ where: { productId: teeId } }), 1);
  });

  await step("Annulation : l'unité revient sur sa variante", async () => {
    await tx((t) => checkout.cancelOrder(t, buyer.user.id, orderId));
    assert.equal(await variantStock(teeId, "noir|xl"), 1);
    assert.equal((await productRow(teeId)).quantity, 7);
  });

  await step("Annulation : variante supprimée entre-temps → rien n'est remis ailleurs", async () => {
    const r = await buy(teeId, "Noir", "XL");
    assert.equal(await variantStock(teeId, "noir|xl"), 0);
    const res = await patch(teeId, {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1100, quantity: 2 },
        { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 4 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal((await productRow(teeId)).quantity, 6);
    await tx((t) => checkout.cancelOrder(t, buyer.user.id, r.order.id));
    assert.equal((await productRow(teeId)).quantity, 6);
    assert.equal((await rows(teeId)).length, 2);
  });

  await step("Réduction -20 % : vaut pour chaque variante ; fin → plus petit prix des variantes", async () => {
    await tx((t) =>
      grant.activateProductPromo(t, {
        shopId: shop.id,
        productId: teeId,
        percent: 20,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
      }),
    );
    const view = (await sheet(teeId, buyer.token)).variants as Variant[];
    const red = view.find((v) => v.variantKey === "rouge|m")!;
    assert.equal(red.priceCents, 960);
    assert.equal(red.compareAtCents, 1200);
    const r = await buy(teeId, "Rouge", "M");
    assert.equal(r.order.productCents, 960);
    assert.equal(r.order.compareAtCents, 1200);
    // Stock modifié pendant la réduction : elle reste.
    const keep = await patch(teeId, {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1100, quantity: 5 },
        { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 3 },
      ],
    });
    assert.equal(keep.status, 200, JSON.stringify(keep.json));
    assert.ok((await productRow(teeId)).activePromoId, "la réduction ne doit pas s'arrêter");
    await tx((t) => grant.endProductPromo(t, teeId, true));
    const row = await productRow(teeId);
    assert.equal(row.priceCents, 1100);
    assert.equal(row.activePromoId, null);
  });

  await step("Prix d'une variante changé pendant une réduction : elle s'arrête", async () => {
    await tx((t) =>
      grant.activateProductPromo(t, {
        shopId: shop.id,
        productId: teeId,
        percent: 10,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
      }),
    );
    const res = await patch(teeId, {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1300, quantity: 5 },
        { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 3 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = await productRow(teeId);
    assert.equal(row.activePromoId, null);
    assert.equal(row.priceCents, 1200);
    assert.equal(row.compareAtCents, null);
  });

  await step("Deux achats simultanés de la dernière unité d'une variante : un seul passe", async () => {
    await patch(teeId, {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1300, quantity: 1 },
        { optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 3 },
      ],
    });
    const outcomes = await Promise.allSettled([
      buy(teeId, "Noir", "M", buyer.user.id),
      buy(teeId, "Noir", "M", rival.user.id),
    ]);
    assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
    assert.equal(await variantStock(teeId, "noir|m"), 0);
    assert.equal((await productRow(teeId)).quantity, 3);
  });

  await step("Couleur retirée : ses variantes partent, le stock suit", async () => {
    const res = await patch(teeId, { colors: ["Rouge"] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual((await rows(teeId)).map((v) => v.variantKey), ["rouge|m"]);
    const row = await productRow(teeId);
    assert.equal(row.quantity, 3);
    assert.equal(row.priceCents, 1200);
  });

  await step("Dernière variante vendue : l'article passe épuisé ; variants: [] le rend simple", async () => {
    await patch(teeId, { variants: [{ optionColor: "Rouge", optionSize: "M", priceCents: 1200, quantity: 1 }] });
    await buy(teeId, "Rouge", "M");
    assert.equal((await productRow(teeId)).status, "SOLD");
    const res = await patch(teeId, { variants: [], quantity: 5, priceCents: 1500 });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = await productRow(teeId);
    assert.equal((await rows(teeId)).length, 0);
    assert.equal(row.quantity, 5);
    assert.equal(row.priceCents, 1500);
    assert.equal(row.status, "ACTIVE");
    const r = await buy(teeId, null, null);
    assert.equal(r.order.productCents, 1500);
  });

  await step("Article sans variantes : achat et annulation comme avant", async () => {
    const r = await buy(plainId, null, null);
    assert.equal(r.order.productCents, 2500);
    assert.equal((await productRow(plainId)).quantity, 3);
    await tx((t) => checkout.cancelOrder(t, buyer.user.id, r.order.id));
    assert.equal((await productRow(plainId)).quantity, 4);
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
