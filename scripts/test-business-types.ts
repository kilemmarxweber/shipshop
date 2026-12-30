/**
 * Types de Business (phase 1) — test d'intégration sur une base de TEST :
 * création par type, pharmacie fermée tant qu'elle n'est pas vérifiée,
 * revue par l'équipe, corrections du vendeur, admin des types, et
 * non-régression des boutiques créées sans type.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-business-types.ts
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
  const business = await import("../src/lib/business/business.server");
  const admin = await import("../src/lib/business/admin.server");
  const { closedSellerMessage, closedShopMessage, OPEN_SHOP } = await import("../src/lib/shop-open");
  const { reactivateUser } = await import("../src/lib/moderation.server");
  const { reactivateSellerShopsIfClear } = await import("../src/lib/shipdeal-preorder/refund-due");
  const { purchaseProduct } = await import("../src/lib/checkout");

  const tag = `bzt-${Date.now().toString(36)}`;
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
  async function rejects(promise: Promise<unknown>, code: string) {
    await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof business.BusinessInputError, `BusinessInputError attendue, reçu ${String(error)}`);
      assert.equal(error.code, code);
      return true;
    });
  }

  // ─── Données ─────────────────────────────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string) => {
    phoneSeq += 1;
    return prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24397${String(phoneSeq).padStart(7, "0")}`,
      },
    });
  };
  const owner = await mkUser("owner");
  const reviewer = await mkUser("reviewer");
  const buyer = await mkUser("buyer");
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  let shopSeq = 0;
  const createShop = async (body: Parameters<typeof business.businessCreateData>[0], ownerId = owner.id) => {
    const extra = await business.businessCreateData(body);
    shopSeq += 1;
    const shop = await prisma.shop.create({
      data: {
        organizationId: org.id,
        ownerUserId: ownerId,
        name: `${tag} ${shopSeq}`,
        slug: `${tag}-${shopSeq}`,
        ...extra.data,
      },
    });
    return { shop, pending: extra.pending };
  };
  const pharmacyInfo = {
    licenseNumber: "AUT/MS/2026/001",
    pharmacist: "Dr Grâce Mbala",
    pharmacistOrder: "ORD-4521",
    licensePhoto: "/uploads/licence-test.jpg",
  };

  console.log(`Types de Business — ${tag}`);

  await step("types préremplis : 42, la pharmacie est vérifiée", async () => {
    const types = await business.listBusinessTypes();
    assert.equal(types.length, 42);
    const pharmacie = types.find((type) => type.id === "pharmacie");
    assert.ok(pharmacie?.requiresVerification);
    assert.equal(types.filter((type) => type.requiresVerification).length, 1);
    // Chaque type a des champs lisibles ; le restaurant demande cuisine et service.
    const restaurant = types.find((type) => type.id === "restaurant");
    assert.deepEqual(
      restaurant?.fields.filter((field) => field.required).map((field) => field.key),
      ["cuisine", "service"],
    );
    assert.ok(types.every((type) => Array.isArray(type.fields)));
  });

  let legacyShopId = "";
  await step("non-régression : boutique sans type, ouverte comme avant", async () => {
    const { shop, pending } = await createShop({});
    legacyShopId = shop.id;
    assert.equal(pending, false);
    assert.equal(shop.isActive, true);
    assert.equal(shop.verification, "NOT_REQUIRED");
    assert.equal(shop.businessTypeId, null);
    assert.deepEqual(shop.businessInfo, {});
  });

  let restaurantId = "";
  await step("restaurant : champs contrôlés, catégories par défaut, ouvert", async () => {
    const { shop, pending } = await createShop({
      businessTypeId: "restaurant",
      businessInfo: { cuisine: ["Congolaise"], service: ["Sur place", "Livraison"], prepTime: "15 à 30 min", junk: 1 },
      coverUrl: "/uploads/cover-test.jpg",
    });
    restaurantId = shop.id;
    assert.equal(pending, false);
    assert.equal(shop.isActive, true);
    assert.deepEqual(shop.businessInfo, { cuisine: ["Congolaise"], service: ["Sur place", "Livraison"], prepTime: "15 à 30 min" });
    assert.deepEqual(shop.mainCategories, ["Aliment"]);
    assert.equal(shop.coverUrl, "/uploads/cover-test.jpg");
  });

  await step("restaurant incomplet, type inconnu, couverture ou catégorie invalide : refusés", async () => {
    await assert.rejects(
      business.businessCreateData({ businessTypeId: "restaurant", businessInfo: { cuisine: ["Congolaise"] } }),
      (error: unknown) => {
        assert.ok(error instanceof business.BusinessInputError);
        assert.equal(error.code, "BUSINESS_INFO_INVALID");
        assert.deepEqual(Object.keys(error.fieldErrors ?? {}), ["service"]);
        assert.match(error.message, /^Service/);
        return true;
      },
    );
    await rejects(business.businessCreateData({ businessTypeId: "salon-de-coiffure" }), "BUSINESS_TYPE_UNKNOWN");
    await rejects(business.businessCreateData({ coverUrl: "https://ailleurs.example/x.jpg" }), "BUSINESS_INVALID");
    await rejects(business.businessCreateData({ mainCategories: ["Médicaments"] }), "BUSINESS_INVALID");
  });

  let pharmacyId = "";
  await step("pharmacie : créée fermée, en attente de vérification", async () => {
    const { shop, pending } = await createShop({ businessTypeId: "pharmacie", businessInfo: pharmacyInfo });
    pharmacyId = shop.id;
    assert.equal(pending, true);
    assert.equal(shop.isActive, false);
    assert.equal(shop.verification, "PENDING");
    assert.ok(shop.verificationSubmittedAt);
    assert.match(closedShopMessage(shop), /attend la vérification/);
  });

  await step("pharmacie sans licence : refusée avant création", async () => {
    const withoutPhoto = { ...pharmacyInfo, licensePhoto: "" };
    await rejects(business.businessCreateData({ businessTypeId: "pharmacie", businessInfo: withoutPhoto }), "BUSINESS_INFO_INVALID");
  });

  await step("pharmacie en attente : ni visible, ni achetable, ni ouvrable", async () => {
    const product = await prisma.product.create({
      data: { shopId: pharmacyId, title: `${tag} paracétamol`, category: "Beauté", priceCents: 500, quantity: 10, status: "ACTIVE" },
    });
    const visible = await prisma.product.findMany({ where: { id: product.id, shop: OPEN_SHOP } });
    assert.equal(visible.length, 0);
    await assert.rejects(
      prisma.$transaction((tx) =>
        purchaseProduct(tx, buyer.id, product.id, { contactPhone: "+243970000000" } as never),
      ),
      /n’accepte pas d’achat/,
    );
    // Garde-fou de la base : même un chemin oublié ne peut pas l'ouvrir.
    await assert.rejects(prisma.shop.update({ where: { id: pharmacyId }, data: { isActive: true } }), /check|contrainte|constraint/i);
  });

  await step("une pharmacie en attente n'empêche pas d'ouvrir un autre Business", async () => {
    assert.equal(await closedSellerMessage(owner.id), null);
    const other = await mkUser("closed");
    const { shop } = await createShop({}, other.id);
    await prisma.shop.update({ where: { id: shop.id }, data: { isActive: false } });
    assert.match((await closedSellerMessage(other.id)) ?? "", /désactivée/);
  });

  await step("réactivation d'un compte : la pharmacie en attente reste fermée", async () => {
    await prisma.shop.update({ where: { id: restaurantId }, data: { isActive: false } });
    await reactivateUser(owner.id);
    const [pharmacy, restaurant] = await Promise.all([
      prisma.shop.findUniqueOrThrow({ where: { id: pharmacyId } }),
      prisma.shop.findUniqueOrThrow({ where: { id: restaurantId } }),
    ]);
    assert.equal(pharmacy.isActive, false);
    assert.equal(restaurant.isActive, true);
  });

  await step("liste admin : le dossier en attente, avec les pièces", async () => {
    const list = await admin.listVerifications("PENDING");
    const row = list.find((shop) => shop.id === pharmacyId);
    assert.ok(row);
    assert.equal((row.businessInfo as Record<string, unknown>).licensePhoto, pharmacyInfo.licensePhoto);
    assert.equal(row.businessType?.id, "pharmacie");
    assert.equal(row.owner?.id, owner.id);
  });

  await step("vue publique : la photo de licence n'est jamais montrée", async () => {
    const shop = await prisma.shop.findUniqueOrThrow({
      where: { id: pharmacyId },
      include: { businessType: { select: business.SHOP_BUSINESS_TYPE_SELECT } },
    });
    const pub = business.shopBusinessView(shop, { full: false });
    assert.equal(pub.businessStatus, "PENDING_VERIFICATION");
    assert.equal("licensePhoto" in pub.businessInfo, false);
    assert.equal(pub.businessInfo.licenseNumber, pharmacyInfo.licenseNumber);
    assert.equal("fields" in (pub.businessType ?? {}), false);
    const full = business.shopBusinessView(shop, { full: true });
    assert.equal(full.businessInfo.licensePhoto, pharmacyInfo.licensePhoto);
  });

  await step("refus : motif obligatoire, puis Business fermé avec le motif", async () => {
    await rejects(business.reviewBusiness({ shopId: pharmacyId, reviewerId: reviewer.id, action: "REJECT" }), "REVIEW_NOTE_REQUIRED");
    const shop = await business.reviewBusiness({
      shopId: pharmacyId,
      reviewerId: reviewer.id,
      action: "REJECT",
      note: "Photo de l’autorisation illisible",
    });
    assert.equal(shop.verification, "REJECTED");
    assert.equal(shop.isActive, false);
    assert.equal(shop.verificationNote, "Photo de l’autorisation illisible");
    assert.match(closedShopMessage(shop), /refusée/);
  });

  await step("le vendeur est prévenu du refus (cloche)", async () => {
    let notice = null;
    for (let i = 0; i < 20 && !notice; i += 1) {
      notice = await prisma.appNotice.findFirst({ where: { userId: owner.id, eventType: "business_rejected" } });
      if (!notice) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.ok(notice, "notification de refus absente");
    assert.match(notice.body, /illisible/);
  });

  await step("dossier refusé : type bloqué, correction = nouvelle vérification", async () => {
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: pharmacyId } });
    await rejects(business.businessUpdateData(shop, { businessTypeId: "boutique" }), "BUSINESS_TYPE_LOCKED");
    const { data, resubmitted } = await business.businessUpdateData(shop, {
      businessInfo: { ...pharmacyInfo, licensePhoto: "/uploads/licence-nette.jpg" },
    });
    assert.equal(resubmitted, true);
    const updated = await prisma.shop.update({ where: { id: pharmacyId }, data });
    assert.equal(updated.verification, "PENDING");
    assert.equal(updated.verificationNote, null);
    assert.equal(updated.isActive, false);
  });

  await step("suspension levée : un dossier non validé reste fermé", async () => {
    await prisma.shop.update({ where: { id: pharmacyId }, data: { suspendedReason: "PREORDER_REFUND_OVERDUE" } });
    await prisma.$transaction((tx) => reactivateSellerShopsIfClear(tx, owner.id));
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: pharmacyId } });
    assert.equal(shop.isActive, false);
    await prisma.shop.update({ where: { id: pharmacyId }, data: { suspendedReason: null } });
  });

  await step("validation : le Business ouvre, une seule fois", async () => {
    const shop = await business.reviewBusiness({ shopId: pharmacyId, reviewerId: reviewer.id, action: "APPROVE" });
    assert.equal(shop.verification, "APPROVED");
    assert.equal(shop.isActive, true);
    await rejects(business.reviewBusiness({ shopId: pharmacyId, reviewerId: reviewer.id, action: "APPROVE" }), "REVIEW_STATE");
    const product = await prisma.product.findFirstOrThrow({ where: { shopId: pharmacyId } });
    const visible = await prisma.product.findMany({ where: { id: product.id, shop: OPEN_SHOP } });
    assert.equal(visible.length, 1);
  });

  await step("Business vérifié : ses informations ne changent plus sans l'équipe", async () => {
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: pharmacyId } });
    await rejects(
      business.businessUpdateData(shop, { businessInfo: { ...pharmacyInfo, pharmacist: "Quelqu’un d’autre" } }),
      "BUSINESS_INFO_LOCKED",
    );
    // La couverture, elle, se change librement.
    const { data } = await business.businessUpdateData(shop, { coverUrl: "/uploads/autre.jpg" });
    assert.deepEqual(data, { coverUrl: "/uploads/autre.jpg" });
  });

  await step("une boutique ouverte ne devient pas pharmacie : nouveau Business", async () => {
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: legacyShopId } });
    await rejects(
      business.businessUpdateData(shop, { businessTypeId: "pharmacie", businessInfo: pharmacyInfo }),
      "BUSINESS_VERIFY_NEW",
    );
    // Vers un type libre : accepté, avec ses champs.
    const { data } = await business.businessUpdateData(shop, {
      businessTypeId: "boulangerie",
      businessInfo: { service: ["Retrait sur place"], preorder: true },
    });
    assert.equal(data.businessTypeId, "boulangerie");
    assert.deepEqual(data.businessInfo, { service: ["Retrait sur place"], preorder: true });
  });

  await step("licence retirée : l'équipe peut refuser un Business validé", async () => {
    const shop = await business.reviewBusiness({
      shopId: pharmacyId,
      reviewerId: reviewer.id,
      action: "REJECT",
      note: "Autorisation expirée",
    });
    assert.equal(shop.isActive, false);
    assert.equal(shop.verification, "REJECTED");
  });

  await step("validation d'un Business suspendu : reste fermé", async () => {
    const { shop } = await createShop({ businessTypeId: "pharmacie", businessInfo: pharmacyInfo });
    await prisma.shop.update({ where: { id: shop.id }, data: { suspendedAt: new Date(), suspendedReason: "TEST" } });
    const reviewed = await business.reviewBusiness({ shopId: shop.id, reviewerId: reviewer.id, action: "APPROVE" });
    assert.equal(reviewed.verification, "APPROVED");
    assert.equal(reviewed.isActive, false);
  });

  const maquisId = `maquis-${tag}`;
  await step("admin : nouveau type sans toucher au code, champs copiés", async () => {
    const type = await admin.createBusinessType({
      id: maquisId,
      label: "Maquis",
      sector: "FOOD",
      icon: "restaurant-outline",
      copyFieldsFrom: "restaurant",
      defaultCategories: ["Aliment"],
    });
    assert.equal(type.id, maquisId);
    assert.deepEqual(
      type.fields.map((field) => field.key),
      ["cuisine", "service", "prepTime", "deliveryInfo"],
    );
    assert.ok(type.sortOrder > 140);
    assert.ok((await business.listBusinessTypes()).some((row) => row.id === maquisId));
    await assert.rejects(
      admin.createBusinessType({ id: maquisId, label: "Maquis", sector: "FOOD" }),
      (error: unknown) => error instanceof business.BusinessInputError && error.code === "TYPE_EXISTS",
    );
    const { shop } = await createShop({ businessTypeId: maquisId, businessInfo: { cuisine: ["Grillades"], service: ["Sur place"] } });
    assert.equal(shop.isActive, true);
  });

  await step("admin : type désactivé = plus proposé, ses boutiques gardées", async () => {
    await admin.updateBusinessType(maquisId, { isActive: false });
    assert.ok(!(await business.listBusinessTypes()).some((row) => row.id === maquisId));
    await rejects(business.businessCreateData({ businessTypeId: maquisId }), "BUSINESS_TYPE_UNKNOWN");
    const all = await admin.listAdminBusinessTypes();
    assert.equal(all.find((row) => row.id === maquisId)?.shopCount, 1);
  });

  await step("admin : champs invalides refusés (schéma)", async () => {
    const parsed = admin.updateTypeSchema.safeParse({
      fields: [{ key: "x y", label: "Mauvaise clé", type: "text" }],
    });
    assert.equal(parsed.success, false);
    await rejects(admin.updateBusinessType("introuvable", { label: "Rien" }), "NOT_FOUND");
  });

  // ─── Nettoyage ───────────────────────────────────────────────────────
  const shops = await prisma.shop.findMany({ where: { organizationId: org.id }, select: { id: true } });
  await prisma.product.deleteMany({ where: { shopId: { in: shops.map((shop) => shop.id) } } });
  await prisma.shop.deleteMany({ where: { organizationId: org.id } });
  await prisma.businessType.deleteMany({ where: { id: maquisId } });
  await prisma.appNotice.deleteMany({ where: { user: { email: { startsWith: tag } } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
  await prisma.organization.delete({ where: { id: org.id } });
  await prisma.$disconnect();

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scénarios OK`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
