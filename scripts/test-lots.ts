/**
 * Lots et péremption (phase 6) — vraies routes (articles, lots, commande)
 * appelées sans serveur, achats et annulations par checkout.ts, tâche
 * périodique, rôle « stock », refus des médicaments, catégorie « Santé »,
 * sur une base de TEST.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-lots.ts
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
  const lotsLib = await import("../src/lib/lots/lots");
  const { runLotJob } = await import("../src/lib/lots/lots.server");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const lotsRoute = await import("../src/app/api/products/[id]/lots/route");
  const lotRoute = await import("../src/app/api/products/[id]/lots/[lotId]/route");
  const orderRoute = await import("../src/app/api/orders/[id]/route");

  const tag = `lot-${Date.now().toString(36)}`;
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

  // ─── Données : une pharmacie, son gestionnaire des stocks, deux clients ──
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
  const buyer = await mkUser("buyer", 200_000);
  const stocker = await mkUser("stocker", 0);
  const preparer = await mkUser("preparer", 0);
  const stranger = await mkUser("stranger", 0);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.user.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: seller.user.id, name: tag, slug: tag, isActive: true },
  });
  await prisma.shopMember.createMany({
    data: [
      { shopId: shop.id, userId: stocker.user.id, role: "STOCK_MANAGER", status: "ACTIVE", acceptedAt: new Date() },
      { shopId: shop.id, userId: preparer.user.id, role: "ORDER_MANAGER", status: "ACTIVE", acceptedAt: new Date() },
    ],
  });
  const { isAllowedProductMediaUrl } = await import("../src/lib/upload-file.server");
  const media = ["/uploads/products/test.jpg", "/api/media/test.jpg", "/uploads/test.jpg"].find(isAllowedProductMediaUrl);
  assert.ok(media, "aucune adresse de média de test acceptée");

  type Json = Record<string, unknown>;
  type LotView = {
    id: string;
    lotNumber: string;
    expiresOn: string | null;
    quantity: number;
    soldQuantity: number;
    expiredQuantity: number;
    expired: boolean;
    variantKey: string;
  };
  type View = { lots: LotView[]; stock: { variantKey: string; quantity: number; untracked: number }[]; product: Json };
  async function call(
    handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
    {
      method = "GET",
      path = "/",
      body,
      token,
      params = {},
    }: { method?: string; path?: string; body?: unknown; token?: string; params?: Record<string, string> },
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
  const patch = (id: string, body: Json, token = seller.token) =>
    call(product.PATCH as never, { method: "PATCH", path: `/api/products/${id}`, token, body, params: { id } });
  const view = async (id: string, token = seller.token) => {
    const res = await call(lotsRoute.GET as never, { path: `/api/products/${id}/lots`, token, params: { id } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return res.json as unknown as View;
  };
  const tracking = (id: string, on: boolean, token = seller.token) =>
    call(lotsRoute.PATCH as never, { method: "PATCH", path: `/api/products/${id}/lots`, token, body: { tracking: on }, params: { id } });
  const addLot = (id: string, body: Json, token = seller.token) =>
    call(lotsRoute.POST as never, { method: "POST", path: `/api/products/${id}/lots`, token, body, params: { id } });
  const editLot = (id: string, lotId: string, body: Json, token = seller.token) =>
    call(lotRoute.PATCH as never, {
      method: "PATCH",
      path: `/api/products/${id}/lots/${lotId}`,
      token,
      body,
      params: { id, lotId },
    });
  const productRow = (id: string) => prisma.product.findUniqueOrThrow({ where: { id } });
  const lotRow = (id: string) => prisma.productLot.findUniqueOrThrow({ where: { id } });
  const buy = (productId: string, quantity = 1, extra: Json = {}) =>
    tx((t) =>
      checkout.purchaseProduct(
        t,
        buyer.user.id,
        productId,
        { fulfillmentType: "PICKUP", contactPhone: "+243810000009", ...extra },
        { quantity },
      ),
    );
  const cancel = (orderId: string) => tx((t) => checkout.cancelOrder(t, buyer.user.id, orderId));
  const orderLots = (orderId: string) =>
    prisma.orderLot.findMany({ where: { orderId }, orderBy: { createdAt: "asc" } });

  const today = lotsLib.todayKey();
  const inDays = (days: number) => new Date(lotsLib.dateOfKey(today).getTime() + days * 86_400_000).toISOString().slice(0, 10);
  /** Le temps passe : la date du lot devient celle d'hier (sans passer par l'API, qui refuse). */
  const ageLot = (lotId: string, days = -1) =>
    prisma.productLot.update({ where: { id: lotId }, data: { expiresOn: lotsLib.dateOfKey(inDays(days)) } });

  const newCare = (extra: Json = {}) => ({
    shopId: shop.id,
    title: `${tag} crème solaire SPF 50`,
    priceCents: 1200,
    quantity: 5,
    category: "Santé",
    images: [media],
    status: "ACTIVE",
    attributes: { typeProduit: "Soin et cosmétique", marque: "Bioderma" },
    ...extra,
  });
  const create = async (extra: Json = {}) => {
    const res = await call(products.POST as never, { method: "POST", path: "/api/products", token: seller.token, body: newCare(extra) });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return (res.json.product as Json).id as string;
  };

  console.log(`Lots — ${tag}`);

  await step("Catégorie « Santé » : fiche (type de produit obligatoire) et types santé", async () => {
    const schema = await prisma.categoryAttributeSchema.findFirst({ where: { category: "Santé" }, orderBy: { version: "desc" } });
    assert.ok(schema, "schéma Santé absent");
    const fields = schema.fields as { key: string; required?: boolean }[];
    assert.ok(fields.find((field) => field.key === "typeProduit")?.required);
    const pharmacie = await prisma.businessType.findUnique({ where: { id: "pharmacie" } });
    assert.ok(pharmacie?.defaultCategories.includes("Santé"), "la pharmacie propose « Santé »");
    const missing = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newCare({ attributes: { marque: "Bioderma" } }),
    });
    assert.equal(missing.status, 400, JSON.stringify(missing.json));
  });

  await step("Médicament refusé à la publication et à la modification (422)", async () => {
    let res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newCare({ title: `${tag} Amoxicilline 500 mg` }),
    });
    assert.equal(res.status, 422, JSON.stringify(res.json));
    assert.equal(res.json.code, "MEDICINE_NOT_ALLOWED");
    res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newCare({ category: "Beauté", attributes: undefined, description: "Paracétamol sirop enfant" }),
    });
    assert.equal(res.status, 422, "la catégorie ne change rien");
    const id = await create({ title: `${tag} gel hydroalcoolique` });
    res = await patch(id, { description: "Remplace le Coartem" });
    assert.equal(res.status, 422, JSON.stringify(res.json));
    res = await patch(id, { description: "Sans rinçage, 70 % d'alcool" });
    assert.equal(res.status, 200, JSON.stringify(res.json));
  });

  let creamId = "";
  let lotA = "";
  let lotB = "";
  await step("Suivi coupé : pas de lot ; activé : le stock reste, unités « sans lot »", async () => {
    creamId = await create();
    let res = await addLot(creamId, { lotNumber: "A1", quantity: 1 });
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json.code, "LOT_TRACKING_OFF");
    res = await tracking(creamId, true);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const v = res.json as unknown as View;
    assert.equal(v.product.lotTracking, true);
    assert.deepEqual(v.stock.map((s) => [s.quantity, s.untracked]), [[5, 5]]);
    assert.equal((await sheet(creamId)).lotTracking, true);
  });

  await step("Stock existant rangé dans un lot (sans changer le stock) et arrivée", async () => {
    let res = await addLot(creamId, { lotNumber: "A1", quantity: 3, expiresOn: inDays(200), source: "UNTRACKED" });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal((await productRow(creamId)).quantity, 5);
    res = await addLot(creamId, { lotNumber: "X9", quantity: 5, expiresOn: inDays(200), source: "UNTRACKED" });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "LOT_UNTRACKED_TOO_MANY");
    assert.match(String(res.json.error), /Seulement 2 unité/);
    res = await addLot(creamId, { lotNumber: "B2", quantity: 4, expiresOn: inDays(60), note: "Livraison grossiste" });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal((await productRow(creamId)).quantity, 9);
    const v = res.json as unknown as View;
    assert.deepEqual(
      v.lots.map((lot) => lot.lotNumber),
      ["B2", "A1"],
      "ordre de vente : la date la plus proche d'abord",
    );
    assert.equal(v.stock[0].untracked, 2);
    lotA = v.lots.find((lot) => lot.lotNumber === "A1")!.id;
    lotB = v.lots.find((lot) => lot.lotNumber === "B2")!.id;
    const moves = await prisma.stockMovement.findMany({ where: { productId: creamId }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(
      moves.map((m) => [m.kind, m.quantity]),
      [
        // Le stock saisi à la publication, lu par le rapport des entrées et sorties.
        ["ADJUSTMENT", 5],
        ["LOT_RECEIPT", 0],
        ["LOT_RECEIPT", 4],
      ],
    );
  });

  await step("Lot refusé : numéro en double, déjà périmé, date impossible", async () => {
    let res = await addLot(creamId, { lotNumber: "b2", quantity: 1, expiresOn: inDays(90) });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "LOT_EXISTS");
    res = await addLot(creamId, { lotNumber: "OLD", quantity: 1, expiresOn: inDays(-1) });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "LOT_EXPIRED");
    res = await addLot(creamId, { lotNumber: "BAD", quantity: 1, expiresOn: "2027-02-30" });
    assert.equal(res.status, 400);
    assert.equal(res.json.error, "Date de péremption impossible");
    assert.equal((await productRow(creamId)).quantity, 9, "rien n'a changé");
  });

  await step("Fiche : stock direct refusé (409 LOT_STOCK), le reste se modifie", async () => {
    let res = await patch(creamId, { quantity: 20 });
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json.code, "LOT_STOCK");
    res = await patch(creamId, { title: `${tag} crème solaire SPF 50+`, quantity: 9 });
    assert.equal(res.status, 200, "même stock renvoyé : accepté");
    const s = await sheet(creamId);
    assert.deepEqual(s.expiries, { "": inDays(60) }, "péremption du prochain lot vendu");
  });

  let firstOrder = "";
  await step("Vente : le lot qui expire le premier part d'abord (FEFO), noté sur la commande", async () => {
    const r = await buy(creamId, 5);
    firstOrder = r.order.id;
    assert.deepEqual(
      (await orderLots(firstOrder)).map((row) => [row.lotNumber, row.quantity]),
      [
        ["B2", 4],
        ["A1", 1],
      ],
    );
    assert.equal((await lotRow(lotB)).quantity, 0);
    assert.equal((await lotRow(lotA)).quantity, 2);
    assert.equal((await productRow(creamId)).quantity, 4);
    const res = await call(orderRoute.GET as never, { path: `/api/orders/${firstOrder}`, token: buyer.token, params: { id: firstOrder } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const lots = (res.json.order as { lots: { lotNumber: string; expiresOn: string; quantity: number }[] }).lots;
    assert.deepEqual(lots.map((lot) => [lot.lotNumber, lot.quantity, String(lot.expiresOn).slice(0, 10)]), [
      ["B2", 4, inDays(60)],
      ["A1", 1, inDays(200)],
    ]);
    const v = await view(creamId);
    assert.equal(v.lots.find((lot) => lot.id === lotB)!.soldQuantity, 4);
    assert.equal(v.stock[0].untracked, 2, "les 2 unités sans lot restent en vente");
  });

  await step("Annulation : les unités retournent dans leurs lots", async () => {
    await cancel(firstOrder);
    assert.equal((await lotRow(lotB)).quantity, 4);
    assert.equal((await lotRow(lotA)).quantity, 3);
    assert.equal((await productRow(creamId)).quantity, 9);
    assert.ok((await orderLots(firstOrder)).every((row) => row.returnedAt));
    const returns = await prisma.stockMovement.count({ where: { productId: creamId, kind: "LOT_RETURN" } });
    assert.equal(returns, 2);
  });

  await step("Achat après la date : le lot périmé sort de la vente avant de servir", async () => {
    await ageLot(lotB);
    const r = await buy(creamId, 1);
    assert.deepEqual(
      (await orderLots(r.order.id)).map((row) => row.lotNumber),
      ["A1"],
      "jamais une unité périmée",
    );
    const b = await lotRow(lotB);
    assert.equal(b.quantity, 0);
    assert.equal(b.expiredQuantity, 4);
    assert.equal((await productRow(creamId)).quantity, 4, "9 − 4 périmées − 1 vendue");
    const expired = await prisma.stockMovement.findFirst({ where: { lotId: lotB, kind: "LOT_EXPIRED" } });
    assert.equal(expired?.quantity, -4);
    const res = await editLot(creamId, lotB, { quantity: 4 });
    assert.equal(res.status, 409, "un lot périmé ne se remet pas en vente");
    assert.equal(res.json.code, "LOT_EXPIRED");
  });

  await step("Retour d'une unité dont le lot a périmé depuis : jamais revendue", async () => {
    const r = await buy(creamId, 1);
    assert.equal((await productRow(creamId)).quantity, 3);
    await ageLot(lotA);
    await cancel(r.order.id);
    // Stock rendu par l'annulation puis aussitôt retiré : il ne remonte pas.
    assert.equal((await productRow(creamId)).quantity, 3);
    assert.equal((await lotRow(lotA)).quantity, 1, "le reste du lot attend la tâche");
    const note = await prisma.stockMovement.findFirst({ where: { orderId: r.order.id, kind: "LOT_EXPIRED" } });
    assert.match(String(note?.note), /après sa péremption/);
  });

  await step("Tâche périodique : lot périmé retiré, boutique et gestionnaire prévenus", async () => {
    const mine = { eventType: "PRODUCT_LOT", href: `/shops/lots?productId=${creamId}` };
    const before = await prisma.appNotice.count({ where: mine });
    const out = await runLotJob();
    assert.ok(out.expired >= 1, JSON.stringify(out));
    const a = await lotRow(lotA);
    assert.equal(a.quantity, 0);
    assert.equal((await productRow(creamId)).quantity, 2, "il reste les 2 unités sans lot");
    const notices = await prisma.appNotice.findMany({
      where: { ...mine, title: "Lot périmé retiré de la vente", body: { contains: "lot A1" } },
    });
    assert.deepEqual(
      notices.map((n) => n.userId).sort(),
      [seller.user.id, stocker.user.id].sort(),
      "propriétaire et rôle « stock », pas le préparateur",
    );
    await runLotJob();
    assert.equal(await prisma.appNotice.count({ where: mine }), before + 2, "une seule fois");
  });

  await step("Alerte 30 jours avant, une seule fois", async () => {
    const res = await addLot(creamId, { lotNumber: "C3", quantity: 2, expiresOn: inDays(10) });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const c3 = (res.json as unknown as View).lots.find((lot) => lot.lotNumber === "C3")!.id;
    await runLotJob();
    assert.ok((await lotRow(c3)).nearExpiryNotifiedAt);
    const where = { href: `/shops/lots?productId=${creamId}`, title: "Lot bientôt périmé", body: { contains: "lot C3" } };
    assert.equal(await prisma.appNotice.count({ where }), 2);
    await runLotJob();
    assert.equal(await prisma.appNotice.count({ where }), 2, "une seule fois");
  });

  await step("Corrections : quantité (inventaire) ; numéro et date figés après une vente", async () => {
    let res = await editLot(creamId, lotA, { lotNumber: "A1-bis" });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "LOT_SOLD");
    const added = await addLot(creamId, { lotNumber: "D4", quantity: 3, expiresOn: inDays(300) });
    const d4 = (added.json as unknown as View).lots.find((lot) => lot.lotNumber === "D4")!.id;
    const stock = (await productRow(creamId)).quantity;
    res = await editLot(creamId, d4, { lotNumber: "D4-2027", expiresOn: inDays(320) });
    assert.equal(res.status, 200, "rien de vendu : corrigeable");
    res = await editLot(creamId, d4, { quantity: 1, note: "2 flacons cassés" });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal((await productRow(creamId)).quantity, stock - 2);
    const move = await prisma.stockMovement.findFirst({ where: { lotId: d4, kind: "LOT_ADJUSTMENT" } });
    assert.equal(move?.quantity, -2);
    assert.equal(move?.note, "2 flacons cassés");
    res = await editLot(creamId, d4, { expiresOn: inDays(-3) });
    assert.equal(res.status, 200);
    assert.equal((await lotRow(d4)).quantity, 0, "date passée : retiré tout de suite");
    res = await editLot("autre", d4, { quantity: 1 });
    assert.equal(res.status, 404, "le lot appartient à l'article");
  });

  await step("Rôles : gestionnaire des stocks oui, préparateur et inconnu non", async () => {
    let res = await addLot(creamId, { lotNumber: "E5", quantity: 2, expiresOn: inDays(100) }, stocker.token);
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const e5 = (res.json as unknown as View).lots.find((lot) => lot.lotNumber === "E5")!.id;
    res = await editLot(creamId, e5, { quantity: 1 }, stocker.token);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    res = await addLot(creamId, { lotNumber: "F6", quantity: 2 }, preparer.token);
    assert.equal(res.status, 403);
    res = await call(lotsRoute.GET as never, { path: "/", token: stranger.token, params: { id: creamId } });
    assert.equal(res.status, 403);
    res = await tracking(creamId, false, preparer.token);
    assert.equal(res.status, 403);
  });

  await step("Variantes : lot par taille, vente dans le lot de la taille achetée", async () => {
    const id = await create({
      title: `${tag} gants d'examen`,
      quantity: undefined,
      sizes: ["M", "L"],
      variants: [
        { optionSize: "M", quantity: 1, priceCents: 900 },
        { optionSize: "L", quantity: 1, priceCents: 900 },
      ],
      attributes: { typeProduit: "Matériel médical" },
    });
    await tracking(id, true);
    let res = await addLot(id, { lotNumber: "G1", quantity: 5, expiresOn: inDays(400) });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "LOT_VARIANT_REQUIRED");
    res = await addLot(id, { lotNumber: "G1", quantity: 5, expiresOn: inDays(400), optionSize: "L" });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    res = await addLot(id, { lotNumber: "G1", quantity: 2, expiresOn: inDays(90), optionSize: "M" });
    assert.equal(res.status, 201, "même numéro, autre taille");
    const variants = await prisma.productVariant.findMany({ where: { productId: id }, orderBy: { optionSize: "asc" } });
    assert.deepEqual(variants.map((v) => [v.optionSize, v.quantity]), [["L", 6], ["M", 3]]);
    assert.equal((await productRow(id)).quantity, 9);
    const r = await buy(id, 2, { optionSize: "L" });
    const rows = await prisma.orderLot.findMany({ where: { orderId: r.order.id }, include: { lot: true } });
    assert.deepEqual(rows.map((row) => [row.lot?.optionSize, row.quantity]), [["L", 2]]);
    const s = await sheet(id);
    assert.deepEqual(s.expiries, { "|m": inDays(90), "|l": inDays(400) });
    res = await patch(id, { variants: [{ optionSize: "M", quantity: 9, priceCents: 900 }, { optionSize: "L", quantity: 3, priceCents: 900 }] });
    assert.equal(res.status, 409, "stock d'une variante par la fiche : refusé");
    res = await patch(id, { variants: [{ optionSize: "M", quantity: 3, priceCents: 1000 }, { optionSize: "L", quantity: 4, priceCents: 1000 }] });
    assert.equal(res.status, 200, `prix changé, même stock : ${JSON.stringify(res.json)}`);
  });

  await step("Suivi coupé puis repris : les lots ne dépassent jamais le stock réel", async () => {
    const id = await create({ title: `${tag} pansements`, quantity: 1, attributes: { typeProduit: "Premiers secours" } });
    await tracking(id, true);
    await addLot(id, { lotNumber: "H1", quantity: 6, expiresOn: inDays(30) });
    await addLot(id, { lotNumber: "H2", quantity: 4, expiresOn: inDays(500) });
    let res = await tracking(id, false);
    assert.equal(res.status, 200);
    res = await patch(id, { quantity: 7 });
    assert.equal(res.status, 200, "suivi coupé : stock direct permis");
    res = await tracking(id, true);
    const v = res.json as unknown as View;
    assert.deepEqual(
      v.lots.map((lot) => [lot.lotNumber, lot.quantity]),
      [
        ["H1", 6],
        ["H2", 1],
      ],
      "le lot qui expire le plus tard est réduit",
    );
    assert.equal(v.stock[0].untracked, 0);
  });

  await step("Article sans suivi par lot : achat, annulation et fiche comme avant", async () => {
    const id = await create({ title: `${tag} thermomètre`, quantity: 3, attributes: { typeProduit: "Dispositif médical" } });
    const r = await buy(id, 1);
    assert.equal(await prisma.orderLot.count({ where: { orderId: r.order.id } }), 0);
    await cancel(r.order.id);
    assert.equal((await productRow(id)).quantity, 3);
    const s = await sheet(id);
    assert.equal(s.lotTracking, false);
    assert.deepEqual(s.expiries, {});
    const res = await patch(id, { quantity: 8 });
    assert.equal(res.status, 200);
  });

  await step("Rapport des entrées et sorties : une vente par lot n'est comptée qu'une fois", async () => {
    const { buildSellerReport } = await import("../src/lib/report-export/seller");
    const { reportRange } = await import("../src/lib/reports");
    const report = await buildSellerReport({
      shops: [{ id: shop.id, name: shop.name }],
      range: reportRange(new URLSearchParams()),
      tz: 0,
    });
    const section = (title: string) => report.sections.find((part) => part.title === title)!.rows;
    const rows = section("Stock par article");
    assert.ok(rows.length >= 3, "des articles suivis par lot dans le rapport");
    const wrong = rows.filter(
      ([, entries, removals, received, pending, stock]) =>
        stock !== Number(entries) - Number(removals) - Number(received) - Number(pending),
    );
    assert.deepEqual(
      wrong.map((row) => `${String(row[0]).replace(tag, "").trim()} : +${row[1]} −${row[2]} −${row[3]} −${row[4]} ≠ ${row[5]}`),
      [],
      "entrées − retraits − sorties = stock",
    );
    assert.ok(section("Entrées et sorties").every((row) => row[3] !== 0), "aucune ligne à zéro unité");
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
