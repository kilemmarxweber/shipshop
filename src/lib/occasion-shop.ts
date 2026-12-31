import { composeAddress } from "@/lib/address";
import { sellerRefused } from "@/lib/age";
import { accountCountryIso, loadSellerAge, sellerAgeMessage } from "@/lib/age.server";
import { resolveCity } from "@/lib/geo/cities";
import { prisma, withDbRetry } from "@/lib/prisma";
import { assertUniqueShopName } from "@/lib/shop-name";
import { ensureMembership } from "@/lib/system-org";
import { slugify } from "@/lib/utils";
import { workAccount, workShopMessage } from "@/lib/work-account";
import { closedSellerMessage, closedShopMessage, OPEN_SHOP } from "@/lib/shop-open";

export async function assertKycApproved(userId: string) {
  const kyc = await withDbRetry(() =>
    prisma.sellerKyc.findUnique({
      where: { userId },
      select: { status: true },
    }),
  );
  if (kyc?.status !== "APPROVED") {
    const err = new Error("KYC_REQUIRED") as Error & { code: string };
    err.code = "KYC_REQUIRED";
    throw err;
  }
}

type StallLocation = {
  lat?: number | null;
  lng?: number | null;
  city?: string | null;
  commune?: string | null;
  quartier?: string | null;
  avenue?: string | null;
  parcelle?: string | null;
};

/** Boutique magasin du vendeur, ou vitrine Occasion créée à la volée. */
export async function resolveOfferShop(opts: {
  userId: string;
  userName: string;
  condition: "NEW_SHOP" | "USED";
  shopId?: string | null;
  location?: StallLocation;
}) {
  if (opts.condition === "NEW_SHOP") {
    if (!opts.shopId) {
      throw new Error("Choisissez le Business");
    }
    const shop = await withDbRetry(() =>
      prisma.shop.findFirst({
        where: {
          id: opts.shopId!,
          ownerUserId: opts.userId,
          ...OPEN_SHOP,
          isOccasionStall: false,
        },
      }),
    );
    if (!shop) {
      throw new Error("Business introuvable ou inactif");
    }
    return shop;
  }

  return ensureOccasionShop(opts.userId, opts.userName, opts.location);
}

export async function ensureOccasionShop(
  userId: string,
  userName: string,
  location?: StallLocation,
) {
  const existing = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { ownerUserId: userId, isOccasionStall: true },
    }),
  );
  if (existing && !existing.isActive) throw new Error(closedShopMessage(existing));

  const lat = location?.lat ?? existing?.lat ?? -4.305;
  const lng = location?.lng ?? existing?.lng ?? 15.311;
  const description = location
    ? composeAddress({
        city: location.city?.trim() || "Kinshasa",
        commune: location.commune,
        quartier: location.quartier,
        avenue: location.avenue,
        parcelle: location.parcelle,
      })
    : existing?.description;

  // Ville annoncée, sinon position réelle : jamais la position par défaut.
  const city = location
    ? await resolveCity({
        name: location.city,
        lat: location.lat,
        lng: location.lng,
        countryIso: await accountCountryIso(userId),
      })
    : null;

  if (existing) {
    return withDbRetry(() =>
      prisma.shop.update({
        where: { id: existing.id },
        data: {
          lat: Number.isFinite(lat) ? lat : existing.lat,
          lng: Number.isFinite(lng) ? lng : existing.lng,
          ...(city ? { cityId: city.id } : {}),
          ...(description ? { description } : {}),
        },
      }),
    );
  }

  // Livreur ou partenaire : pas de vitrine non plus (celle d'avant reste).
  const work = await workAccount(userId);
  if (!work.canOpenShop) throw new Error(workShopMessage(work));

  const closed = await closedSellerMessage(userId);
  if (closed) throw new Error(closed);

  const { sellerStatus, sellerMinAge } = await loadSellerAge(userId);
  if (sellerRefused(sellerStatus)) {
    throw new Error(sellerAgeMessage(sellerStatus, sellerMinAge));
  }

  const { org } = await ensureMembership(userId);
  const first = userName.trim().split(/\s+/)[0] || "Client";
  let name = `Occasion · ${first}`.slice(0, 80);
  try {
    name = await assertUniqueShopName(name);
  } catch {
    name = `Occasion · ${first} ${userId.slice(-4)}`.slice(0, 80);
    name = await assertUniqueShopName(name);
  }

  let slug = slugify(name) || `occasion-${userId.slice(-6)}`;
  const clash = await withDbRetry(() =>
    prisma.shop.findUnique({
      where: { organizationId_slug: { organizationId: org.id, slug } },
    }),
  );
  if (clash) slug = `${slug}-${Date.now().toString(36)}`;

  return withDbRetry(() =>
    prisma.shop.create({
      data: {
        organizationId: org.id,
        ownerUserId: userId,
        name,
        slug,
        description: description ?? "Vitrine occasion Kuetu Shop",
        lat: Number.isFinite(lat) ? lat : -4.305,
        lng: Number.isFinite(lng) ? lng : 15.311,
        cityId: city?.id ?? null,
        isOccasionStall: true,
        isActive: true,
      },
    }),
  );
}
