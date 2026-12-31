/**
 * Attributs des articles selon la catégorie (phase 2) — test d'intégration
 * sur une base de TEST : schémas préremplis, contrôle à la création et à la
 * modification, versions (un ancien article garde ses libellés), admin, et
 * non-régression des anciens articles et des anciennes applications.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-category-attributes.ts
 */
import assert from "node:assert/strict";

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

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const attrs = await import("../src/lib/product-attributes/attributes.server");
  const { attributeFieldsSchema, sizeConfigSchema } = await import("../src/lib/product-attributes/fields");
  const { CATEGORIES } = await import("../src/lib/categories");
  const { cartVariant } = await import("../src/lib/cart-variant");

  const tag = `cat-${Date.now().toString(36)}`;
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
  async function rejectsAttributes(promise: Promise<unknown>, key: string) {
    await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof attrs.AttributesInputError, `AttributesInputError attendue, reçu ${String(error)}`);
      assert.ok(error.fieldErrors[key], `erreur attendue sur ${key} : ${JSON.stringify(error.fieldErrors)}`);
      return true;
    });
  }
  async function rejectsSave(promise: Promise<unknown>, code: string) {
    await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof attrs.SchemaSaveError, `SchemaSaveError attendue, reçu ${String(error)}`);
      assert.equal(error.code, code);
      return true;
    });
  }

  // ─── Données ─────────────────────────────────────────────────────────
  const admin = await prisma.user.create({
    data: { name: `${tag} admin`, email: `${tag}-admin@test.local`, emailVerified: true },
  });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, ownerUserId: admin.id, name: tag, slug: tag, isActive: true },
  });
  const createProduct = async (category: string, attributes?: unknown, extra: Record<string, unknown> = {}) => {
    const data = await attrs.productAttributesData(category, attributes);
    return prisma.product.create({
      data: {
        shopId: shop.id,
        title: `${tag} ${category}`,
        priceCents: 1500,
        category,
        images: ["/uploads/test.jpg"],
        status: "ACTIVE",
        ...data,
        ...extra,
      },
    });
  };
  const original = await attrs.currentSchema("Tech");

  console.log(`Attributs par catégorie — ${tag}`);

  await step("schémas préremplis : 16 catégories (Santé comprise), tous valides", async () => {
    const schemas = await attrs.listCurrentSchemas();
    assert.deepEqual(
      schemas.map((item) => item.category).sort(),
      CATEGORIES.map((item) => item.id).sort(),
    );
    const rows = await prisma.categoryAttributeSchema.findMany({ where: { version: 1 } });
    assert.equal(rows.length, 16);
    for (const row of rows) {
      const fields = attributeFieldsSchema.safeParse(row.fields);
      assert.ok(fields.success, `${row.category} : ${fields.error?.issues[0]?.message}`);
      if (row.sizes) assert.ok(sizeConfigSchema.safeParse(row.sizes).success, `${row.category} : tailles`);
    }
    const maison = schemas.find((item) => item.category === "Maison")!;
    assert.equal(maison.sizes?.one, "Dimension");
    assert.equal(maison.sizes?.dimension, true);
    assert.ok(maison.sizes?.presets.includes("160 × 200 cm"));
    assert.equal(schemas.find((item) => item.category === "Aliment")!.colors, false);
    assert.equal(schemas.find((item) => item.category === "Tech")!.sizes, null);
  });

  let techV1Id = "";
  await step("création : caractéristiques contrôlées et rangées", async () => {
    const product = await createProduct("Tech", {
      marque: "Samsung",
      etat: "neuf",
      ram: "8 Go",
      stockage: "3 To",
      processeur: "Exynos 2400",
      accessoires: ["chargeur", "Boîte d'origine"],
      inconnu: "ignoré",
    });
    techV1Id = product.id;
    assert.equal(product.attributesVersion, 1);
    assert.deepEqual(product.attributes, {
      marque: "Samsung",
      etat: "Neuf",
      ram: "8 Go",
      stockage: "3 To",
      processeur: "Exynos 2400",
      accessoires: ["Chargeur", "Boîte d'origine"],
    });
  });

  await step("création : champ obligatoire vide ou choix fermé inconnu, refusés", async () => {
    await rejectsAttributes(attrs.productAttributesData("Tech", { marque: "Apple" }), "etat");
    await rejectsAttributes(
      attrs.productAttributesData("Auto", { etat: "Occasion", carburant: "Charbon" }),
      "carburant",
    );
    await rejectsAttributes(attrs.productAttributesData("Parfum", { contenance: { amount: 50, unit: "kg" } }), "contenance");
    await rejectsAttributes(attrs.productAttributesData("Aliment", { expiration: "31/12/2027" }), "expiration");
  });

  await step("ancienne application (rien d'envoyé) : rien d'imposé, version notée", async () => {
    const product = await createProduct("Tech");
    assert.deepEqual(product.attributes, {});
    assert.equal(product.attributesVersion, 1);
  });

  await step("catégorie inconnue (import, ancien serveur) : sans attributs", async () => {
    const data = await attrs.productAttributesData("Divers", { marque: "X" });
    assert.deepEqual(data, { attributes: {}, attributesVersion: null });
  });

  await step("fiche : caractéristiques en texte, titre des tailles selon la catégorie", async () => {
    const product = await prisma.product.findUniqueOrThrow({ where: { id: techV1Id } });
    const view = await attrs.productAttributeView(product);
    assert.deepEqual(
      view.attributeLines.map((line) => `${line.label}: ${line.text}`),
      [
        "Marque: Samsung",
        "État: Neuf",
        "Stockage: 3 To",
        "RAM: 8 Go",
        "Processeur: Exynos 2400",
        "Accessoires inclus: Chargeur, Boîte d'origine",
      ],
    );
    assert.equal(view.sizeLabel, null);
    const shoes = await createProduct("Chaussures", { systemePointure: "EU", genre: "Homme" }, { sizes: ["42", "47"] });
    assert.equal((await attrs.productAttributeView(shoes)).sizeLabel, "Pointure");
    const bed = await createProduct("Maison", { matiere: "Mousse", epaisseur: { amount: "25", unit: "cm" } });
    const bedView = await attrs.productAttributeView(bed);
    assert.equal(bedView.sizeLabel, "Dimension");
    assert.deepEqual(bedView.attributeLines.map((line) => line.text), ["Mousse", "25 cm"]);
  });

  await step("ancien article (avant la mise à jour) : fiche inchangée", async () => {
    const old = await prisma.product.create({
      data: {
        shopId: shop.id,
        title: `${tag} ancien`,
        priceCents: 900,
        category: "Chaussures",
        images: ["/uploads/old.jpg"],
        sizes: ["40"],
        status: "ACTIVE",
      },
    });
    assert.equal(old.attributesVersion, null);
    assert.deepEqual(old.attributes, {});
    assert.deepEqual(await attrs.productAttributeView(old), { attributeLines: [], sizeLabel: null });
    // Modifié sans toucher aux caractéristiques ni à la catégorie : rien ne bouge.
    assert.deepEqual(await attrs.productAttributesUpdate(old, "Chaussures", undefined), {});
  });

  await step("dimensions libres : achetables telles qu'écrites, pas une autre", async () => {
    const bed = await createProduct("Maison", {}, { sizes: ["160 × 200 cm", "100 × 210 cm"] });
    assert.deepEqual(cartVariant(bed, null, "100 × 210 cm"), { optionColor: null, optionSize: "100 × 210 cm" });
    assert.throws(() => cartVariant(bed, null, "90 × 190 cm"), /taille n'existe pas/);
  });

  await step("admin : nouvelle version, les anciens articles gardent la leur", async () => {
    assert.ok(original);
    const fields = original.fields
      .filter((field) => field.key !== "processeur")
      .map((field) => (field.key === "marque" ? { ...field, label: "Fabricant" } : field));
    fields.push({ key: "ecran", label: "Écran", type: "measure", units: ["pouces"], max: 100 });
    const saved = await attrs.saveCategorySchema("Tech", { fields, sizes: null, colors: true }, admin.id);
    assert.equal(saved.changed, true);
    assert.equal(saved.schema.version, 2);
    // L'article rempli en version 1 garde « Marque » et son processeur.
    const v1 = await attrs.productAttributeView(await prisma.product.findUniqueOrThrow({ where: { id: techV1Id } }));
    assert.equal(v1.attributeLines[0].label, "Marque");
    assert.ok(v1.attributeLines.some((line) => line.label === "Processeur"));
    // Un nouvel article suit la version 2.
    const fresh = await createProduct("Tech", { marque: "Tecno", etat: "Neuf", ecran: { amount: "6,7", unit: "pouces" } });
    assert.equal(fresh.attributesVersion, 2);
    const view = await attrs.productAttributeView(fresh);
    assert.deepEqual(view.attributeLines.map((line) => `${line.label}: ${line.text}`), [
      "Fabricant: Tecno",
      "État: Neuf",
      "Écran: 6,7 pouces",
    ]);
  });

  await step("admin : rien de changé (même dans un autre ordre) = pas de version", async () => {
    const current = (await attrs.currentSchema("Tech"))!;
    const again = await attrs.saveCategorySchema(
      "Tech",
      { colors: current.colors, sizes: null, fields: current.fields.map((field) => ({ ...field })) },
      admin.id,
    );
    assert.equal(again.changed, false);
    const reordered = current.fields.map((field) =>
      Object.fromEntries(Object.entries(field).reverse()),
    );
    const third = await attrs.saveCategorySchema("Tech", { fields: reordered, sizes: null, colors: true }, admin.id);
    assert.equal(third.changed, false);
    assert.equal((await attrs.currentSchema("Tech"))!.version, 2);
  });

  await step("admin : définitions invalides ou catégorie inconnue, refusées", async () => {
    await rejectsSave(
      attrs.saveCategorySchema("Tech", { fields: [{ key: "a", label: "A", type: "choice" }], sizes: null, colors: true }, admin.id),
      "INVALID",
    );
    await rejectsSave(attrs.saveCategorySchema("Tech", { fields: "x" }, admin.id), "INVALID");
    await rejectsSave(attrs.saveCategorySchema("Divers", { fields: [], sizes: null, colors: true }, admin.id), "NOT_FOUND");
  });

  await step("admin : deux enregistrements en même temps, jamais deux fois la même version", async () => {
    const base = (await attrs.currentSchema("Livres"))!;
    const outcomes = await Promise.allSettled(
      ["Collection", "Format"].map((label) =>
        attrs.saveCategorySchema(
          "Livres",
          { fields: [...base.fields, { key: "extra", label, type: "text" }], sizes: null, colors: false },
          admin.id,
        ),
      ),
    );
    const done = outcomes.filter((item) => item.status === "fulfilled");
    assert.ok(done.length >= 1);
    for (const item of outcomes) {
      if (item.status === "rejected") {
        assert.ok(item.reason instanceof attrs.SchemaSaveError && item.reason.code === "CONFLICT", String(item.reason));
      }
    }
    const versions = await prisma.categoryAttributeSchema.findMany({ where: { category: "Livres" }, select: { version: true } });
    assert.equal(new Set(versions.map((row) => row.version)).size, versions.length);
  });

  await step("modification : catégorie changée = caractéristiques remises à zéro", async () => {
    const tech = await prisma.product.findUniqueOrThrow({ where: { id: techV1Id } });
    const moved = await attrs.productAttributesUpdate(tech, "Gaming", undefined);
    assert.deepEqual(moved, { attributes: {}, attributesVersion: 1 });
    // Envoyées : contrôlées avec la version en cours (2), donc « processeur » est retiré.
    const edited = await attrs.productAttributesUpdate(tech, "Tech", { ...(tech.attributes as object), etat: "Occasion" });
    assert.equal(edited.attributesVersion, 2);
    assert.equal((edited.attributes as Record<string, unknown>).processeur, undefined);
    assert.equal((edited.attributes as Record<string, unknown>).etat, "Occasion");
    await rejectsAttributes(attrs.productAttributesUpdate(tech, "Tech", { marque: "Samsung" }), "etat");
  });

  await step("admin : liste avec le nombre d'articles par catégorie", async () => {
    const list = await attrs.listAdminSchemas();
    assert.equal(list.length, 16);
    const tech = list.find((item) => item.category === "Tech")!;
    assert.equal(tech.schema.version, 2);
    assert.ok(tech.products >= 3);
    assert.ok(tech.withAttributes >= 3);
    const shoes = list.find((item) => item.category === "Chaussures")!;
    assert.ok(shoes.products > shoes.withAttributes, "l'ancien article est compté sans attributs");
  });

  // ─── Nettoyage ───────────────────────────────────────────────────────
  await prisma.product.deleteMany({ where: { shopId: shop.id } });
  await prisma.shop.deleteMany({ where: { id: shop.id } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.categoryAttributeSchema.deleteMany({ where: { createdById: admin.id } });
  await prisma.user.deleteMany({ where: { id: admin.id } });
  await prisma.$disconnect();

  const failed = results.filter((item) => !item.ok);
  console.log(`${results.length - failed.length}/${results.length} scénarios OK`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
