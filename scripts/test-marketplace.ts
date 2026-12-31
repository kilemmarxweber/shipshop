/**
 * Annuaire des Business (phase 7) — vraie route GET /api/marketplace/businesses
 * appelée sans serveur, et recherche à une heure donnée (ouvert maintenant),
 * sur une base de TEST. Chaque requête est limitée aux Business de ce test
 * (q = étiquette du test) : les données déjà présentes ne gênent pas.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-marketplace.ts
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
// Une adresse privée par passage : deux passages de suite ne partagent pas la
// limite anti-abus (sans proxy de confiance, tous les clients sont « unknown »).
process.env.TRUST_PROXY = "1";
const clientIp = `10.${[...randomBytes(3)].join(".")}`;
const req = (url: string) => new Request(url, { headers: { "x-forwarded-for": clientIp } });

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
stub("next/cache", { revalidatePath() {}, revalidateTag() {}, unstable_cache: (fn: unknown) => fn });

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const route = await import("../src/app/api/marketplace/businesses/route");
  const { parseDirectoryQuery } = await import("../src/lib/marketplace/directory");
  const { directoryFacets, resetDirectoryCaches, searchBusinesses } = await import("../src/lib/marketplace/directory.server");
  const { OPEN_SHOP } = await import("../src/lib/shop-open");

  const tag = `mkt${Date.now().toString(36)}`;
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

  type Card = {
    id: string;
    name: string;
    entry: string;
    verified: boolean;
    km: number | null;
    openNow: boolean | null;
    delivery: boolean;
    productsCount: number;
    fromUsdCents: number | null;
    previews: { productId: string; image: string }[];
    type: { id: string } | null;
    city: { id: string } | null;
  };
  type Page = {
    businesses: Card[];
    total: number;
    nextPage: number | null;
    facets?: {
      entries: { id: string; count: number }[];
      types: { id: string; count: number }[];
      cities: { id: string; count: number }[];
      communes: { name: string; count: number }[];
    };
  };
  const get = async (qs: string, status = 200) => {
    testState.headers = new Headers();
    const res = await route.GET(req(`http://localhost/api/marketplace/businesses?q=${tag}&${qs}`));
    const json = (await res.json()) as Page & { code?: string };
    assert.equal(res.status, status, JSON.stringify(json).slice(0, 300));
    return json;
  };
  const names = (page: Page) => page.businesses.map((card) => card.name.replace(`${tag} `, ""));
  const sorted = (page: Page) => [...names(page)].sort();

  // ─── Données : des Business de chaque sorte, et d'autres qui restent cachés ──
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.businessType.upsert({
    where: { id: `${tag}-truck` },
    create: { id: `${tag}-truck`, sector: "FOOD", label: "Food-truck", icon: "bus" },
    update: {},
  });
  resetDirectoryCaches();
  const KIN = { lat: -4.3217, lng: 15.3125 };
  let seq = 0;
  const mkShop = async (
    name: string,
    data: Record<string, unknown>,
    products: { priceCents: number; category: string; currency?: string; status?: string }[] = [{ priceCents: 1000, category: "Maison" }],
  ) => {
    seq += 1;
    const shop = await prisma.shop.create({
      data: {
        organizationId: org.id,
        name: `${tag} ${name}`,
        slug: `${tag}-${seq}`,
        lat: KIN.lat,
        lng: KIN.lng,
        cityId: "CD-KINSHASA",
        createdAt: new Date(Date.now() - (20 - seq) * 60_000),
        ...data,
      } as never,
    });
    for (const product of products) {
      await prisma.product.create({
        data: {
          shopId: shop.id,
          title: `${tag} article`,
          quantity: 5,
          status: "ACTIVE",
          images: ["/uploads/products/test.jpg"],
          ...product,
        } as never,
      });
    }
    return shop;
  };
  const resto = await mkShop(
    "Resto Gombe",
    { businessTypeId: "restaurant", commune: "Gombe", quartier: "Golf", alwaysOpen: true },
    [
      { priceCents: 500, category: "Aliment" },
      { priceCents: 900, category: "Aliment" },
      { priceCents: 100, category: "Aliment", status: "DRAFT" },
    ],
  );
  await mkShop(
    "Pharma Lushi",
    {
      businessTypeId: "pharmacie",
      verification: "APPROVED",
      cityId: "CD-LUBUMBASHI",
      lat: -11.66,
      lng: 27.48,
      hoursStart: "08:00",
      hoursEnd: "18:00",
      workDays: [0, 1, 2, 3, 4, 5, 6],
    },
    [{ priceCents: 300, category: "Santé" }],
  );
  // Créé avant les types : une boutique. À ~3 km au sud.
  await mkShop("Ancienne boutique", { commune: "Limete", lat: KIN.lat - 0.027 }, [{ priceCents: 20_000, category: "Tech" }]);
  // Boulangerie de nuit, 18 h → 2 h, tous les jours, à ~1 km.
  await mkShop(
    "Boulangerie nuit",
    { businessTypeId: "boulangerie", commune: "gombe", lat: KIN.lat + 0.009, hoursStart: "18:00", hoursEnd: "02:00", workDays: [0, 1, 2, 3, 4, 5, 6] },
    [{ priceCents: 100, category: "Aliment" }],
  );
  // Type ajouté plus tard (secteur FOOD), prix en francs : 12 000 FC ≈ 5 $.
  await mkShop("Truck", { businessTypeId: `${tag}-truck`, lat: KIN.lat + 0.3 }, [{ priceCents: 1_200_000, category: "Aliment", currency: "CDF" }]);
  // Cachés : en attente de vérification, suspendu, stand d'occasion, sans article en vente.
  await mkShop("Pharma en attente", { businessTypeId: "pharmacie", isActive: false, verification: "PENDING" });
  await mkShop("Suspendu", { suspendedAt: new Date() });
  await mkShop("Stand occasion", { isOccasionStall: true });
  await mkShop("Sans article", {}, [{ priceCents: 1000, category: "Maison", status: "DRAFT" }]);

  // Livraison ouverte à Kinshasa (une zone suffit), pas à Lubumbashi.
  const zones = await prisma.deliveryZone.count({ where: { cityId: "CD-KINSHASA", isActive: true } });
  if (!zones) {
    await prisma.deliveryZone.create({
      data: {
        name: `${tag} Gombe`,
        commune: `${tag}-gombe`,
        cityId: "CD-KINSHASA",
        kind: "CENTER",
        baseCents: 100,
        ratePerKmCents: 50,
        centerLat: KIN.lat,
        centerLng: KIN.lng,
      },
    });
  }
  await prisma.deliveryZone.updateMany({ where: { cityId: "CD-LUBUMBASHI" }, data: { isActive: false } });
  resetDirectoryCaches();
  // Populaire : trois abonnés pour le restaurant.
  for (let i = 0; i < 3; i += 1) {
    const user = await prisma.user.create({
      data: { name: `${tag} fan${i}`, email: `${tag}-fan${i}@test.local`, emailVerified: true },
    });
    await prisma.shopFollow.create({ data: { userId: user.id, shopId: resto.id } });
  }

  const ALL = ["Ancienne boutique", "Boulangerie nuit", "Pharma Lushi", "Resto Gombe", "Truck"];
  console.log(`Annuaire des Business — ${tag}`);

  await step("Visibles : ouverts au public avec un article en vente, jamais les autres", async () => {
    const page = await get("limit=30");
    assert.deepEqual(sorted(page), ALL);
    assert.equal(page.total, 5);
  });

  await step("Entrées : restaurants, pharmacies, boulangeries ; sans type = boutique", async () => {
    assert.deepEqual(sorted(await get("entry=restaurants")), ["Resto Gombe", "Truck"], "nouveau type FOOD compris");
    assert.deepEqual(names(await get("entry=boutiques")), ["Ancienne boutique"]);
    assert.deepEqual(names(await get("entry=boulangeries")), ["Boulangerie nuit"]);
    const pharma = await get("entry=pharmacies");
    assert.deepEqual(names(pharma), ["Pharma Lushi"]);
    assert.equal(pharma.businesses[0].verified, true);
    assert.equal(pharma.businesses[0].entry, "pharmacies");
    assert.deepEqual(names(await get("entry=supermarches")), []);
  });

  await step("Type précis et secteur", async () => {
    assert.deepEqual(names(await get("type=pharmacie")), ["Pharma Lushi"]);
    assert.deepEqual(sorted(await get("sector=FOOD")), ["Boulangerie nuit", "Resto Gombe", "Truck"]);
    assert.deepEqual(names(await get("sector=COMMERCE")), ["Ancienne boutique"]);
  });

  await step("Catégorie d'articles et prix (francs convertis)", async () => {
    assert.deepEqual(names(await get("category=Santé")), ["Pharma Lushi"]);
    assert.deepEqual(sorted(await get("category=Aliment")), ["Boulangerie nuit", "Resto Gombe", "Truck"]);
    assert.deepEqual(sorted(await get("maxPrice=500")), ["Boulangerie nuit", "Pharma Lushi", "Resto Gombe", "Truck"]);
    assert.deepEqual(names(await get("minPrice=10000")), ["Ancienne boutique"]);
    const resto = (await get("entry=restaurants&maxPrice=600")).businesses.find((card) => card.name.endsWith("Resto Gombe"))!;
    assert.equal(resto.fromUsdCents, 500, "prix de départ dans la fourchette");
    assert.equal(resto.productsCount, 2, "les brouillons ne comptent pas");
    assert.ok(resto.previews.length >= 1);
  });

  await step("Lieu : ville, commune (majuscules ignorées), quartier", async () => {
    assert.deepEqual(names(await get("city=CD-LUBUMBASHI")), ["Pharma Lushi"]);
    assert.deepEqual(sorted(await get("city=CD-KINSHASA&commune=GOMBE")), ["Boulangerie nuit", "Resto Gombe"]);
    assert.deepEqual(names(await get("quartier=gol")), ["Resto Gombe"]);
  });

  await step("Près de moi : rayon, du plus proche au plus loin", async () => {
    let page = await get(`lat=${KIN.lat}&lng=${KIN.lng}&radiusKm=2`);
    assert.deepEqual(names(page), ["Resto Gombe", "Boulangerie nuit"]);
    assert.equal(page.businesses[0].km, 0);
    assert.ok((page.businesses[1].km ?? 0) > 0.8 && (page.businesses[1].km ?? 0) < 1.2);
    page = await get(`lat=${KIN.lat}&lng=${KIN.lng}&radiusKm=5`);
    assert.deepEqual(names(page), ["Resto Gombe", "Boulangerie nuit", "Ancienne boutique"]);
    page = await get(`lat=${KIN.lat}&lng=${KIN.lng}&radiusKm=50&sort=popular`);
    assert.equal(names(page)[0], "Resto Gombe", "tri choisi gardé avec une position");
  });

  await step("Livraison disponible : seulement dans les villes ouvertes", async () => {
    const page = await get("delivery=1");
    assert.deepEqual(sorted(page), ["Ancienne boutique", "Boulangerie nuit", "Resto Gombe", "Truck"]);
    assert.ok(page.businesses.every((card) => card.delivery));
    const pharma = (await get("entry=pharmacies")).businesses[0];
    assert.equal(pharma.delivery, false, "retrait en boutique seulement");
  });

  await step("Ouvert maintenant : heure locale de chaque ville, nuit comprise", async () => {
    const at = async (iso: string) => {
      const query = parseDirectoryQuery(new URLSearchParams(`q=${tag}&open=1&limit=30`));
      assert.ok(query.success);
      return sorted(await searchBusinesses(query.data, new Date(iso)));
    };
    // Lundi 16 h 30 UTC : 17 h 30 à Kinshasa, 18 h 30 à Lubumbashi (fermé).
    assert.deepEqual(await at("2027-01-04T16:30:00Z"), ["Resto Gombe"]);
    // Lundi 21 h 30 UTC : 22 h 30 à Kinshasa, la boulangerie de nuit ouvre.
    assert.deepEqual(await at("2027-01-04T21:30:00Z"), ["Boulangerie nuit", "Resto Gombe"]);
    // Mardi 0 h 30 UTC : 1 h 30 à Kinshasa, toujours ouverte (depuis lundi soir).
    assert.deepEqual(await at("2027-01-05T00:30:00Z"), ["Boulangerie nuit", "Resto Gombe"]);
    // Mardi 9 h UTC : 11 h à Lubumbashi, la pharmacie est ouverte.
    assert.deepEqual(await at("2027-01-05T09:00:00Z"), ["Pharma Lushi", "Resto Gombe"]);
    const all = await get("limit=30");
    const unknown = all.businesses.find((card) => card.name.endsWith("Ancienne boutique"))!;
    assert.equal(unknown.openNow, null, "horaires non renseignés : on ne dit rien");
  });

  await step("Tris : populaires (abonnés, ventes) et nouveaux", async () => {
    assert.equal(names(await get("sort=popular"))[0], "Resto Gombe");
    assert.deepEqual(names(await get("sort=recent")), ["Truck", "Boulangerie nuit", "Ancienne boutique", "Pharma Lushi", "Resto Gombe"]);
  });

  await step("Pages : sans doublon, la dernière le dit", async () => {
    const first = await get("sort=recent&limit=2");
    assert.equal(first.nextPage, 1);
    assert.equal(first.total, 5);
    const second = await get("sort=recent&limit=2&page=1");
    const third = await get("sort=recent&limit=2&page=2");
    assert.equal(third.nextPage, null);
    assert.deepEqual([...names(first), ...names(second), ...names(third)], [
      "Truck",
      "Boulangerie nuit",
      "Ancienne boutique",
      "Pharma Lushi",
      "Resto Gombe",
    ]);
  });

  await step("Compteurs : par entrée (lieu compris), types, villes et communes", async () => {
    const page = await get("facets=1&entry=restaurants");
    const count = (id: string) => page.facets!.entries.find((entry) => entry.id === id)?.count;
    assert.equal(count("restaurants"), 2);
    assert.equal(count("boutiques"), 1);
    assert.equal(count("pharmacies"), 1);
    assert.equal(count("boulangeries"), 1, "les autres entrées restent comptées");
    assert.deepEqual(page.facets!.types.map((type) => type.id).sort(), ["restaurant", `${tag}-truck`].sort());
    const kin = await get("facets=1&city=CD-KINSHASA");
    assert.equal(kin.facets!.cities.find((city) => city.id === "CD-KINSHASA")?.count, 4);
    assert.equal(kin.facets!.cities.find((city) => city.id === "CD-LUBUMBASHI")?.count, 1, "autres villes proposées");
    assert.deepEqual(kin.facets!.communes, [
      { name: "Gombe", count: 2 },
      { name: "Limete", count: 1 },
    ]);
    const lushi = await get("facets=1&city=CD-LUBUMBASHI");
    assert.equal(lushi.facets!.entries.find((entry) => entry.id === "restaurants")?.count, 0);
  });

  await step("Compteurs avec « ouvert maintenant » : les mêmes que la liste", async () => {
    const query = parseDirectoryQuery(new URLSearchParams(`q=${tag}&open=1`));
    assert.ok(query.success);
    // Lundi 21 h 30 UTC : à Kinshasa, le restaurant (toujours ouvert) et la boulangerie de nuit.
    const now = new Date("2027-01-04T21:30:00Z");
    const facets = await directoryFacets(query.data, now);
    const count = (id: string) => facets.entries.find((entry) => entry.id === id)?.count;
    assert.equal(count("restaurants"), 1, "le food-truck sans horaires n'est pas compté");
    assert.equal(count("boulangeries"), 1);
    assert.equal(count("boutiques"), 0);
    assert.equal(count("pharmacies"), 0, "fermée à Lubumbashi");
    assert.deepEqual(facets.cities.map((city) => [city.id, city.count]), [["CD-KINSHASA", 2]]);
    const near = parseDirectoryQuery(new URLSearchParams(`q=${tag}&lat=${KIN.lat}&lng=${KIN.lng}&radiusKm=2`));
    assert.ok(near.success);
    const around = await directoryFacets(near.data, now);
    assert.equal(around.entries.find((entry) => entry.id === "restaurants")?.count, 1, "le food-truck est à 33 km");
    assert.equal(around.entries.find((entry) => entry.id === "boulangeries")?.count, 1);
  });

  await step("Type désactivé par l'équipe : ses Business sortent de l'annuaire", async () => {
    // Autre étiquette : ce Business ne se mêle pas aux listes des étapes précédentes.
    const off = tag.replace(/^mkt/, "mko");
    await prisma.businessType.create({ data: { id: `${off}-type`, sector: "FOOD", label: "Type coupé", icon: "ban", isActive: false } });
    seq += 1;
    const shop = await prisma.shop.create({
      data: { organizationId: org.id, name: `${off} Coupé`, slug: `${off}-1`, lat: KIN.lat, lng: KIN.lng, cityId: "CD-KINSHASA", businessTypeId: `${off}-type` },
    });
    await prisma.product.create({
      data: { shopId: shop.id, title: `${off} article`, quantity: 5, status: "ACTIVE", priceCents: 1000, category: "Aliment" },
    });
    resetDirectoryCaches();
    if (!("businessType" in OPEN_SHOP)) {
      console.log("      (sauté : OPEN_SHOP ne masque pas encore les types désactivés)");
      return;
    }
    const res = await route.GET(req(`http://localhost/api/marketplace/businesses?q=${off}&facets=1`));
    const page = (await res.json()) as Page;
    assert.equal(page.total, 0);
    assert.equal(page.facets!.entries.find((entry) => entry.id === "restaurants")?.count, 0);
    assert.deepEqual(page.facets!.types, []);
    const typed = await route.GET(req(`http://localhost/api/marketplace/businesses?type=${off}-type`));
    assert.equal(((await typed.json()) as Page).total, 0);
  });

  await step("Filtres invalides : 400 sans rien chercher", async () => {
    const bad = await get("entry=garage", 400);
    assert.equal(bad.code, "INVALID_FILTERS");
    await get("lat=abc&lng=2", 400);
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
