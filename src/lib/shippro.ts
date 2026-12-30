/**
 * ShipPro : 30 jours d'abonnement boutique, 10 $US convertis dans la devise
 * de la boutique, débités du portefeuille du propriétaire.
 *
 * Règles d'argent :
 * - le contrôle porte sur le solde total de la devise, et le débit puise
 *   Ventes → Recharges → Livraisons (avant, seul le pot Ventes était débité :
 *   « Solde du pot insuffisant », erreur 500, alors que le total suffisait) ;
 * - portefeuille verrouillé, puis boutique relue sous ce verrou : deux achats
 *   simultanés se suivent, chacun débite et chacun prolonge de 30 jours ;
 * - avec une clé d'idempotence, la même demande rejouée ne débite qu'une fois ;
 * - un refus ou une erreur annule toute la transaction : aucun débit partiel.
 */
import { authorizeSpend } from "@/lib/security/wallet-pin/spend";
import { creditTreasury } from "@/lib/platform-ledger";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { lockWallet } from "@/lib/payments/ledger";
import {
  beginIdempotentInTx,
  completeIdempotentInTx,
  findIdempotentOp,
  fingerprintPayload,
  isUniqueConflict,
} from "@/lib/payments/idempotent-op";
import {
  type AppCurrency,
  formatMoney,
  fromUsdCents,
  parseCurrency,
  shopFxRates,
  walletCents,
} from "@/lib/money";
import { drainBucketsData, materializedBuckets } from "@/lib/wallet-buckets";

export const SHIPPRO_USD_CENTS = 1000;
export const SHIPPRO_DAYS = 30;
const DAY_MS = 86_400_000;
const SCOPE = "SHIPPRO" as const;

export type ShipProErrorCode =
  | "INSUFFICIENT_BALANCE"
  | "SHOP_NOT_FOUND"
  | "NO_SELLER"
  | "IN_PROGRESS"
  | "IDEMPOTENCY_KEY_INVALID"
  | "IDEMPOTENCY_KEY_REUSED";

export type ShipProErrorDetails = {
  priceCents?: number;
  currency?: AppCurrency;
  /** Seulement quand le demandeur est le propriétaire du portefeuille. */
  availableCents?: number;
};

/** Refus métier : la route le renvoie tel quel (pas d'erreur 500). */
export class ShipProError extends Error {
  constructor(
    message: string,
    readonly code: ShipProErrorCode,
    readonly status: number,
    readonly details: ShipProErrorDetails = {},
  ) {
    super(message);
    this.name = "ShipProError";
  }
}

export type ShipProPurchase = {
  proUntil: string;
  priceCents: number;
  currency: AppCurrency;
  transactionId: string;
  /** true : même clé déjà traitée, rien n'a été débité cette fois. */
  replayed?: boolean;
};

export function shipProPrice(shop: {
  currency?: string | null;
  fxCdfPerUsd?: number | null;
  fxKwPerUsd?: number | null;
}) {
  const currency = parseCurrency(shop.currency);
  const priceCents = Math.round(
    fromUsdCents(SHIPPRO_USD_CENTS, currency, shopFxRates(shop)),
  );
  return { currency, priceCents };
}

type Db = typeof prisma;
type Tx = Prisma.TransactionClient;

async function chargeShipPro(
  tx: Tx,
  input: { shopId: string; actorUserId: string; key: string | null; now: Date },
): Promise<ShipProPurchase> {
  const shop = await tx.shop.findUnique({
    where: { id: input.shopId },
    select: {
      id: true,
      ownerUserId: true,
      currency: true,
      fxCdfPerUsd: true,
      fxKwPerUsd: true,
    },
  });
  if (!shop) {
    throw new ShipProError("Boutique introuvable", "SHOP_NOT_FOUND", 404);
  }
  const ownerId = shop.ownerUserId;
  if (!ownerId) {
    throw new ShipProError("Boutique sans vendeur", "NO_SELLER", 400);
  }
  const { currency, priceCents } = shipProPrice(shop);

  const wallet = await tx.wallet.upsert({
    where: { userId: ownerId },
    create: { userId: ownerId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, wallet.id);
  const locked = await tx.wallet.findUnique({ where: { id: wallet.id } });
  if (!locked) throw new Error("Portefeuille introuvable");
  // Relue après le verrou : un achat simultané a déjà pu prolonger.
  const fresh = await tx.shop.findUnique({
    where: { id: shop.id },
    select: { proUntil: true },
  });

  const available = walletCents(locked, currency);
  const isOwner = input.actorUserId === ownerId;
  if (available < priceCents) {
    const usd = currency === "USD" ? "" : ` (10 $US en ${currency})`;
    throw new ShipProError(
      isOwner
        ? `Solde insuffisant pour ShopPro : il faut ${formatMoney(priceCents, currency)}${usd}, ton portefeuille en contient ${formatMoney(available, currency)}. Recharge-le puis réessaie.`
        : `Solde insuffisant pour ShopPro : il faut ${formatMoney(priceCents, currency)}${usd} dans le portefeuille du propriétaire de la boutique.`,
      "INSUFFICIENT_BALANCE",
      400,
      isOwner
        ? { priceCents, currency, availableCents: available }
        : { priceCents, currency },
    );
  }

  // PIN de la personne qui agit : un gérant ne peut pas saisir celui du propriétaire.
  await authorizeSpend(tx, input.actorUserId, currency, priceCents);
  const before = materializedBuckets(locked, currency);
  const patch = drainBucketsData(locked, currency, priceCents, [
    "VENDOR",
    "BUYER",
    "COURIER",
  ]);
  const after = materializedBuckets({ ...locked, ...patch }, currency);
  await tx.wallet.update({ where: { id: locked.id }, data: patch });

  const base =
    fresh?.proUntil && fresh.proUntil > input.now ? fresh.proUntil : input.now;
  const proUntil = new Date(base.getTime() + SHIPPRO_DAYS * DAY_MS);

  const row = await tx.walletTransaction.create({
    data: {
      walletId: locked.id,
      type: "PLATFORM_FEE",
      amountCents: -priceCents,
      currency,
      balanceAfterCents: available - priceCents,
      provider: "INTERNAL",
      status: "SUCCESS",
      reference: `PRO-${shop.id.slice(0, 8)}`,
      metadata: {
        kind: "SHIPPRO",
        shopId: shop.id,
        days: SHIPPRO_DAYS,
        usdCents: SHIPPRO_USD_CENTS,
        proFrom: base.toISOString(),
        proUntil: proUntil.toISOString(),
        // pots débités, pour pouvoir rapprocher le journal des soldes
        buckets: {
          VENDOR: before.VENDOR - after.VENDOR,
          BUYER: before.BUYER - after.BUYER,
          COURIER: before.COURIER - after.COURIER,
        },
        actorUserId: input.actorUserId,
        idempotencyKey: input.key,
      },
    },
    select: { id: true },
  });
  // Compté dans les gains Kwetu Shop.
  await creditTreasury(tx, {
    amountCents: priceCents,
    currency,
    kind: "PRO",
    shopId: shop.id,
    actorUserId: input.actorUserId,
    fx: shopFxRates(shop),
    sourceRef: `wtx:${row.id}`,
  });
  await tx.shop.update({ where: { id: shop.id }, data: { proUntil } });

  return {
    proUntil: proUntil.toISOString(),
    priceCents,
    currency,
    transactionId: row.id,
  };
}

function idempotencyError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("Clé d’idempotence manquante ou invalide")) {
    return new ShipProError(
      "Clé d'idempotence invalide",
      "IDEMPOTENCY_KEY_INVALID",
      400,
    );
  }
  if (message.startsWith("Clé d’idempotence déjà utilisée")) {
    return new ShipProError(
      "Cette demande a déjà servi pour une autre opération : recharge la page puis réessaie.",
      "IDEMPOTENCY_KEY_REUSED",
      409,
    );
  }
  if (message.startsWith("Paiement déjà en cours")) {
    return inProgress();
  }
  return null;
}

function inProgress() {
  return new ShipProError(
    "Activation ShopPro déjà en cours : patiente quelques secondes.",
    "IN_PROGRESS",
    409,
  );
}

/**
 * Débite ShipPro et prolonge la boutique de 30 jours.
 * L'appelant a déjà vérifié que `actorUserId` peut gérer la boutique.
 */
export async function purchaseShipPro(
  input: {
    shopId: string;
    actorUserId: string;
    idempotencyKey?: string | null;
    now?: Date;
  },
  db: Db = prisma,
): Promise<ShipProPurchase> {
  const key = input.idempotencyKey?.trim() || null;
  const requestHash = fingerprintPayload({ op: SCOPE, shopId: input.shopId });
  try {
    return await db.$transaction(async (tx) => {
      if (key) {
        const began = await beginIdempotentInTx(tx, {
          userId: input.actorUserId,
          scope: SCOPE,
          key,
          requestHash,
        });
        if (began.replayed) {
          return {
            ...(began.replay.response as ShipProPurchase),
            replayed: true,
          };
        }
      }
      const result = await chargeShipPro(tx, {
        shopId: input.shopId,
        actorUserId: input.actorUserId,
        key,
        now: input.now ?? new Date(),
      });
      if (key) {
        await completeIdempotentInTx(tx, {
          userId: input.actorUserId,
          scope: SCOPE,
          key,
          httpStatus: 200,
          response: result,
        });
      }
      return result;
    });
  } catch (error) {
    if (error instanceof ShipProError) throw error;
    if (key && isUniqueConflict(error)) {
      // Même clé envoyée deux fois en même temps : la première a terminé.
      const row = await findIdempotentOp({
        userId: input.actorUserId,
        scope: SCOPE,
        key,
      });
      if (row?.status === "COMPLETED" && row.requestHash === requestHash) {
        return { ...(row.response as ShipProPurchase), replayed: true };
      }
      throw inProgress();
    }
    throw idempotencyError(error) ?? error;
  }
}
