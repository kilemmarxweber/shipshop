/**
 * Attributs des articles (phase 2) — les vraies routes de l'API, appelées
 * sans serveur : création, fiche, modification, liste vendeur, catalogue
 * public et admin. Sessions créées en base, envoyées en « Bearer » comme
 * l'app mobile. Next (en-têtes de requête, cache) est remplacé par un
 * minimum, aucun e-mail ni message n'est envoyé (pas de SMTP dans l'env).
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-category-attributes-routes.ts
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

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
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const catalog = await import("../src/app/api/catalog/attributes/route");
  const adminList = await import("../src/app/api/admin/category-attributes/route");
  const adminSave = await import("../src/app/api/admin/category-attributes/[category]/route");

  const tag = `catr-${Date.now().toString(36)}`;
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

  // ─── Données : un vendeur, un admin, une boutique ouverte ─────────────
  const mkUser = async (role: string) => {
    const user = await prisma.user.create({
      data: { name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, emailVerified: true },
    });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    return { user, token };
  };
  const seller = await mkUser("seller");
  const admin = await mkUser("admin");
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { organizationId: system.id, userId: admin.user.id, role: "admin" } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: seller.user.id, name: tag, slug: tag, isActive: true },
  });
  // Un média accepté par l'API (même règle que les envois de l'app).
  const { isAllowedProductMediaUrl } = await import("../src/lib/upload-file.server");
  const media = ["/uploads/products/test.jpg", "/api/media/test.jpg", "/uploads/test.jpg"].find(isAllowedProductMediaUrl);
  assert.ok(media, "aucune adresse de média de test acceptée");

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
    return { status: res.status, headers: res.headers, json: (await res.json()) as Json };
  }
  const newProduct = (category: string, extra: Json = {}) => ({
    shopId: shop.id,
    title: `${tag} ${category}`,
    priceCents: 2500,
    category,
    images: [media],
    status: "ACTIVE",
    ...extra,
  });
  const get = async (id: string) =>
    (await call(product.GET, { path: `/api/products/${id}`, token: seller.token, params: { id } })).json.product as Json;

  console.log(`Routes des attributs — ${tag}`);

  await step("GET /api/catalog/attributes : public, 15 catégories, cache court", async () => {
    const res = await call(catalog.GET as never, { path: "/api/catalog/attributes" });
    assert.equal(res.status, 200);
    const schemas = res.json.schemas as { category: string; fields: unknown[] }[];
    assert.equal(schemas.length, 15);
    assert.ok(schemas.find((item) => item.category === "Tech")!.fields.length > 0);
    assert.match(res.headers.get("cache-control") ?? "", /max-age=60/);
  });

  let techId = "";
  await step("POST /api/products : caractéristiques contrôlées et enregistrées", async () => {
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newProduct("Tech", { attributes: { marque: "Infinix", etat: "neuf", ram: "8 Go" } }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const created = res.json.product as Json;
    techId = created.id as string;
    assert.equal(created.attributesVersion, 1);
    assert.deepEqual(created.attributes, { marque: "Infinix", etat: "Neuf", ram: "8 Go" });
  });

  await step("POST /api/products : obligatoire vide = 400 ATTRIBUTES_INVALID avec le champ", async () => {
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newProduct("Tech", { attributes: { marque: "Infinix" } }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "ATTRIBUTES_INVALID");
    assert.equal(res.json.error, "Indique : État");
    assert.ok((res.json.fieldErrors as Json).etat);
  });

  let oldAppId = "";
  await step("POST /api/products sans attributs (ancienne app) : accepté comme avant", async () => {
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newProduct("Tech", { colors: ["Noir"] }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    oldAppId = (res.json.product as Json).id as string;
    assert.deepEqual((res.json.product as Json).attributes, {});
  });

  await step("GET /api/products/:id : caractéristiques en texte et titre des tailles", async () => {
    const tech = await get(techId);
    assert.deepEqual(tech.attributeLines, [
      { key: "marque", label: "Marque", text: "Infinix" },
      { key: "etat", label: "État", text: "Neuf" },
      { key: "ram", label: "RAM", text: "8 Go" },
    ]);
    const res = await call(products.POST as never, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: newProduct("Maison", { sizes: ["160 × 200 cm", "100 × 210 cm"], attributes: { matiere: "Mousse" } }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const bed = await get((res.json.product as Json).id as string);
    assert.equal(bed.sizeLabel, "Dimension");
    assert.deepEqual(bed.sizes, ["160 × 200 cm", "100 × 210 cm"]);
  });

  await step("PATCH sans attributs (prix) : un ancien article reste tel quel", async () => {
    const old = await prisma.product.create({
      data: { shopId: shop.id, title: `${tag} ancien`, priceCents: 900, category: "Tech", images: [media!], status: "ACTIVE" },
    });
    const res = await call(product.PATCH as never, {
      method: "PATCH",
      path: `/api/products/${old.id}`,
      token: seller.token,
      params: { id: old.id },
      body: { priceCents: 1200, category: "Tech", title: old.title },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const after = await prisma.product.findUniqueOrThrow({ where: { id: old.id } });
    assert.equal(after.priceCents, 1200);
    assert.equal(after.attributesVersion, null, "pas de version imposée");
    assert.deepEqual(after.attributes, {});
    assert.deepEqual((await get(old.id)).attributeLines, []);
  });

  await step("PATCH avec attributs : contrôlés (400), puis enregistrés", async () => {
    const bad = await call(product.PATCH as never, {
      method: "PATCH",
      path: `/api/products/${oldAppId}`,
      token: seller.token,
      params: { id: oldAppId },
      body: { attributes: { stockage: "128 Go" } },
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, "ATTRIBUTES_INVALID");
    const good = await call(product.PATCH as never, {
      method: "PATCH",
      path: `/api/products/${oldAppId}`,
      token: seller.token,
      params: { id: oldAppId },
      body: { attributes: { stockage: "128 Go", etat: "Occasion" } },
    });
    assert.equal(good.status, 200, JSON.stringify(good.json));
    assert.deepEqual(
      ((await get(oldAppId)).attributeLines as { text: string }[]).map((line) => line.text),
      ["Occasion", "128 Go"],
    );
  });

  await step("PATCH catégorie changée : caractéristiques remises à zéro", async () => {
    const res = await call(product.PATCH as never, {
      method: "PATCH",
      path: `/api/products/${oldAppId}`,
      token: seller.token,
      params: { id: oldAppId },
      body: { category: "Gaming" },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const moved = await prisma.product.findUniqueOrThrow({ where: { id: oldAppId } });
    assert.equal(moved.category, "Gaming");
    assert.deepEqual(moved.attributes, {});
  });

  await step("GET /api/products?mine=1 : la liste vendeur porte les caractéristiques", async () => {
    const res = await call(products.GET as never, {
      path: `/api/products?mine=1&shopId=${shop.id}`,
      token: seller.token,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 300));
    const row = (res.json.products as Json[]).find((item) => item.id === techId);
    assert.ok(row, "article absent de la liste");
    assert.deepEqual(row.attributes, { marque: "Infinix", etat: "Neuf", ram: "8 Go" });
    assert.equal(row.attributesVersion, 1);
  });

  await step("Admin : réservé à l'équipe (401 sans session, 403 vendeur)", async () => {
    assert.equal((await call(adminList.GET as never, {})).status, 401);
    assert.equal((await call(adminList.GET as never, { token: seller.token })).status, 403);
    const put = await call(adminSave.PUT as never, {
      method: "PUT",
      token: seller.token,
      params: { category: "Tech" },
      body: { fields: [], sizes: null, colors: true },
    });
    assert.equal(put.status, 403);
  });

  await step("Admin : liste, nouvelle version (catégorie encodée), refus d'un schéma invalide", async () => {
    const list = await call(adminList.GET as never, { token: admin.token });
    assert.equal(list.status, 200);
    const bags = (list.json.categories as { category: string; schema: { version: number; fields: unknown[] } }[]).find(
      (item) => item.category === "Sacs & bijoux",
    )!;
    const res = await call(adminSave.PUT as never, {
      method: "PUT",
      token: admin.token,
      params: { category: encodeURIComponent("Sacs & bijoux") },
      body: {
        fields: [...bags.schema.fields, { key: "fermeture", label: "Fermeture", type: "choice", options: ["Zip", "Bouton"] }],
        sizes: { label: "Tailles", one: "Taille", presets: ["Petit", "Grand"], custom: true },
        colors: true,
      },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.changed, true);
    assert.equal((res.json.schema as Json).version, bags.schema.version + 1);
    const pub = await call(catalog.GET as never, {});
    const current = (pub.json.schemas as { category: string; version: number }[]).find((item) => item.category === "Sacs & bijoux")!;
    assert.equal(current.version, bags.schema.version + 1);
    const bad = await call(adminSave.PUT as never, {
      method: "PUT",
      token: admin.token,
      params: { category: "Tech" },
      body: { fields: [{ key: "x", label: "X", type: "measure" }], sizes: null, colors: true },
    });
    assert.equal(bad.status, 400);
    assert.match(String(bad.json.error), /unité/);
    const unknown = await call(adminSave.PUT as never, {
      method: "PUT",
      token: admin.token,
      params: { category: "Divers" },
      body: { fields: [], sizes: null, colors: true },
    });
    assert.equal(unknown.status, 404);
  });

  // ─── Nettoyage ───────────────────────────────────────────────────────
  await prisma.productPriceHistory.deleteMany({ where: { shopId: shop.id } });
  await prisma.product.deleteMany({ where: { shopId: shop.id } });
  await prisma.shop.deleteMany({ where: { id: shop.id } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.member.deleteMany({ where: { userId: admin.user.id } });
  await prisma.categoryAttributeSchema.deleteMany({ where: { createdById: admin.user.id } });
  await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
  await prisma.$disconnect();

  const failed = results.filter((item) => !item.ok);
  console.log(`${results.length - failed.length}/${results.length} scénarios OK`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
