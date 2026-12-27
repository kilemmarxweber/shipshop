import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

/** Bump when schema fields change so HMR doesn't keep a stale PrismaClient. */
const PRISMA_SCHEMA_REV = 80;
const USER_HAS_LIVE_ACCESS =
  Prisma.UserScalarFieldEnum.liveAccessGrantedAt === "liveAccessGrantedAt";
const CHALLENGE_HAS_PRODUCT =
  Prisma.DailyChallengeScalarFieldEnum.productId === "productId";
const CHALLENGE_HAS_PROGRAMMED =
  Prisma.DailyChallengeScalarFieldEnum.programmed === "programmed";

/** Forces a reload if the generated client predates cart_item.quantity. */
const CART_ITEM_HAS_QUANTITY =
  Prisma.CartItemScalarFieldEnum.quantity === "quantity";
const SHOP_HAS_HOURS = Prisma.ShopScalarFieldEnum.alwaysOpen === "alwaysOpen";
const COURIER_HAS_ARCHIVE =
  Prisma.CourierScalarFieldEnum.archivedAt === "archivedAt";
const SHOP_HAS_PRO_UNTIL = Prisma.ShopScalarFieldEnum.proUntil === "proUntil";
const SHOP_HAS_SOCIAL = Prisma.ShopScalarFieldEnum.tiktokUrl === "tiktokUrl";
const PRODUCT_HAS_CREATOR_BPS =
  Prisma.ProductScalarFieldEnum.creatorCommissionBps === "creatorCommissionBps";
const ORDER_HAS_FEE_BPS =
  Prisma.OrderScalarFieldEnum.saleFeeBps === "saleFeeBps";
const SHOP_BOOST_HAS_TARGET_CITY =
  Prisma.ShopBoostScalarFieldEnum.targetCity === "targetCity";
const LIVE_GUEST_HAS_MIC = Prisma.LiveGuestScalarFieldEnum.micOn === "micOn";
const CREATOR_LIVE_HAS_MIC =
  Prisma.CreatorLiveScalarFieldEnum.micOn === "micOn";
const CREATOR_LIVE_HAS_LIKE =
  Prisma.CreatorLiveScalarFieldEnum.likeCount === "likeCount";
const CREATOR_LIVE_HAS_BACKDROP =
  Prisma.CreatorLiveScalarFieldEnum.backdropPreset === "backdropPreset";
const LIVE_HAS_RTC_SIGNAL = Prisma.ModelName.LiveRtcSignal === "LiveRtcSignal";
const PRODUCT_HAS_COMPARE_AT =
  Prisma.ProductScalarFieldEnum.compareAtCents === "compareAtCents";
const HAS_SHOP_REWARD_STATE =
  Prisma.ModelName.ShopRewardState === "ShopRewardState";
const HAS_EVENT_TICKETS = Prisma.ModelName.Event === "Event";

export const PRISMA_FEATURES = {
  shopBoostZoneTargeting: SHOP_BOOST_HAS_TARGET_CITY,
  eventTickets: HAS_EVENT_TICKETS,
} as const;

/**
 * Empreinte du client généré : tous ses modèles et tous leurs champs. Le serveur
 * de développement garde un client d'un rechargement à l'autre ; quand le numéro
 * ci-dessus était oublié, l'ancien client restait en place après une
 * régénération (« reading 'updateMany' » sur un nouveau modèle, champ inconnu).
 */
const PRISMA_SCHEMA_KEY = JSON.stringify([
  PRISMA_SCHEMA_REV,
  Prisma.ModelName,
  Object.entries(Prisma).filter(([name]) => name.endsWith("ScalarFieldEnum")),
]);

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  pgPool: Pool | undefined;
  prismaSchemaKey: string | undefined;
};

function createPrismaClient() {
  const pool =
    globalForPrisma.pgPool ??
    new Pool({
      connectionString: process.env.DATABASE_URL!,
      max: 10,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 60_000,
      allowExitOnIdle: true,
    });

  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.pgPool = pool;
  }

  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

function getPrismaClient() {
  const existing = globalForPrisma.prisma;
  // Recreate if HMR kept a client generated before schema changes.
  if (
    existing &&
    globalForPrisma.prismaSchemaKey === PRISMA_SCHEMA_KEY &&
    typeof existing.cartItem?.findMany === "function" &&
    typeof existing.sellerKyc?.findMany === "function" &&
    typeof existing.mediaModerationEvent?.findMany === "function" &&
    typeof existing.wantedRequest?.findMany === "function" &&
    typeof existing.wantedOffer?.findMany === "function" &&
    typeof existing.productComment?.findMany === "function" &&
    typeof existing.soundtrack?.findMany === "function" &&
    typeof existing.userMoneyContact?.findMany === "function" &&
    typeof existing.moneyMovement?.findMany === "function" &&
    typeof existing.contentSourceConfig?.findUnique === "function" &&
    typeof existing.mediaReview?.findMany === "function" &&
    typeof existing.productDwell?.findMany === "function" &&
    typeof existing.productFavorite?.findMany === "function" &&
    typeof existing.productSheetVisit?.findMany === "function" &&
    typeof existing.courierCompany?.findMany === "function" &&
    typeof existing.platformFee?.findMany === "function" &&
    typeof existing.appNotice?.findMany === "function" &&
    typeof existing.shopBoost?.findMany === "function" &&
    typeof existing.commerceFunnelEvent?.findMany === "function" &&
    typeof existing.productCreatorShare?.findMany === "function" &&
    typeof existing.brandCampaign?.findMany === "function" &&
    typeof existing.accountBadge?.findMany === "function" &&
    typeof existing.userActivityDay?.findMany === "function" &&
    typeof existing.creatorLive?.findMany === "function" &&
    typeof existing.liveGuest?.findMany === "function" &&
    typeof existing.liveRtcSignal?.findMany === "function" &&
    typeof existing.idempotentOperation?.findMany === "function" &&
    typeof existing.shopRewardState?.findUnique === "function" &&
    typeof existing.productPromo?.findMany === "function" &&
    typeof existing.shipDealSupply?.findMany === "function" &&
    CART_ITEM_HAS_QUANTITY &&
    SHOP_HAS_HOURS &&
    COURIER_HAS_ARCHIVE &&
    SHOP_HAS_PRO_UNTIL &&
    SHOP_HAS_SOCIAL &&
    PRODUCT_HAS_CREATOR_BPS &&
    ORDER_HAS_FEE_BPS &&
    SHOP_BOOST_HAS_TARGET_CITY &&
    CHALLENGE_HAS_PRODUCT &&
    CHALLENGE_HAS_PROGRAMMED &&
    LIVE_GUEST_HAS_MIC &&
    CREATOR_LIVE_HAS_MIC &&
    CREATOR_LIVE_HAS_LIKE &&
    CREATOR_LIVE_HAS_BACKDROP &&
    LIVE_HAS_RTC_SIGNAL &&
    PRODUCT_HAS_COMPARE_AT &&
    HAS_SHOP_REWARD_STATE &&
    USER_HAS_LIVE_ACCESS
  ) {
    return existing;
  }
  const client = createPrismaClient();
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.prisma = client;
    globalForPrisma.prismaSchemaKey = PRISMA_SCHEMA_KEY;
  }
  return client;
}

export const prisma = getPrismaClient();

const TRANSIENT_PRISMA_CODES = new Set([
  "P1001", // can't reach DB
  "P1002", // timed out
  "P1008", // operations timed out
  "P1017", // server closed connection
  "P2024", // pool timeout
  "P2034", // write conflict / deadlock
  "P2039", // (adapter) transient
]);

function isTransientDbError(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    TRANSIENT_PRISMA_CODES.has(error.code)
  ) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("08P01") ||
    message.includes("57P01") ||
    message.includes("ECONNRESET") ||
    message.includes("ECONNREFUSED") ||
    message.includes("Connection terminated") ||
    message.includes("connection timeout") ||
    // Attente d'une connexion du pool expirée : la requête n'a pas été envoyée.
    message.includes("timeout exceeded when trying to connect") ||
    message.includes("prepared statement") ||
    message.includes("bind message") ||
    message.includes("Client was closed") ||
    message.includes("too many clients")
  );
}

/** Retry flaky local Prisma Postgres / pooler bind errors. */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientDbError(error) || attempt === attempts - 1) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  throw lastError;
}
