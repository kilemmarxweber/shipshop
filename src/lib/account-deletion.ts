import { Prisma } from "@/generated/prisma/client";
import {
  emailClaimAttemptsIdentifier,
  emailClaimIdentifier,
  hasRealEmail,
} from "@/lib/email-claim";
import { walletCents } from "@/lib/money";
import {
  passwordForceChangeIdentifier,
  passwordResetAttemptsIdentifier,
  passwordResetIdentifier,
} from "@/lib/password-reset";
import { prisma } from "@/lib/prisma";
import {
  deleteUploadByPublicUrl,
  relativeUploadPathFromUrl,
} from "@/lib/upload-file.server";
import { toPublicUploadPath } from "@/lib/upload-url";
import { refreshNeeds } from "@/lib/wanted-need.server";

type Db = Prisma.TransactionClient | typeof prisma;

/** Nom affiché à la place du client dans les commandes conservées. */
export const DELETED_ACCOUNT_NAME = "Compte supprimé";
const DELETED_VALUE = "supprimé";

/** Commande encore en cours : l'acheteur attend, ou peut être remboursé. */
const OPEN_ORDER = [
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
] as const;

export type DeletionTodoCode =
  | "orders"
  | "issues"
  | "wallet"
  | "payments"
  | "shopOrders"
  | "shop"
  | "events"
  | "deliveries"
  | "tickets";

/**
 * Ce qui reste ouvert sur le compte. `blocking` : à régler avant la
 * suppression, sinon quelqu'un perd de l'argent ou une commande.
 */
export type DeletionTodo = {
  code: DeletionTodoCode;
  count: number;
  blocking: boolean;
};

const BLOCKING_LABEL: Record<DeletionTodoCode, string> = {
  orders: "commande(s) en cours",
  issues: "litige(s) ouvert(s)",
  wallet: "solde du portefeuille non nul",
  payments: "paiement(s) ou retrait(s) en attente",
  shopOrders: "commande(s) de la boutique en cours",
  shop: "boutique à fermer",
  events: "événement(s) organisé(s) non terminé(s)",
  deliveries: "livraison(s) en cours",
  tickets: "billet(s) à venir",
};

export class AccountDeletionBlockedError extends Error {
  constructor(readonly todos: DeletionTodo[]) {
    super(
      `À régler avant la suppression : ${todos
        .map((todo) => BLOCKING_LABEL[todo.code])
        .join(", ")}.`,
    );
  }
}

export async function getDeletionTodos(
  userId: string,
  db: Db = prisma,
): Promise<DeletionTodo[]> {
  const now = new Date();
  const orders = await db.order.count({
    where: { buyerId: userId, status: { in: [...OPEN_ORDER] } },
  });
  const issues = await db.orderIssue.count({
    where: { buyerId: userId, status: { notIn: ["RESOLVED", "REJECTED"] } },
  });
  const wallet = await db.wallet.findUnique({ where: { userId } });
  const withdrawals = await db.withdrawal.count({
    where: { userId, status: "PENDING" },
  });
  const movements = await db.moneyMovement.count({
    where: {
      OR: [{ payerUserId: userId }, { beneficiaryUserId: userId }],
      status: { in: ["CREATED", "AWAITING_FUNDS"] },
      expiresAt: { gt: now },
    },
  });
  // Remboursement qui attend encore l'argent du vendeur : à verser par ce
  // compte, ou à recevoir par lui.
  const refundsPending =
    (await db.orderRefund.count({
      where: {
        status: "PENDING_FUNDS",
        OR: [{ sellerUserId: userId }, { buyerId: userId }],
      },
    })) +
    (await db.shipDeal.count({
      where: {
        mode: "PREORDER",
        refundDueAt: { not: null },
        stage: { in: ["CANCELLED", "UNAVAILABLE"] },
        OR: [{ shop: { ownerUserId: userId } }, { buyerUserId: userId }],
      },
    }));
  const shopOrders = await db.order.count({
    where: { shop: { ownerUserId: userId }, status: { in: [...OPEN_ORDER] } },
  });
  const shops = await db.shop.count({
    where: { ownerUserId: userId, isActive: true },
  });
  const events = await db.event.count({
    where: { organizerUserId: userId, status: { in: ["ON_SALE", "CLOSED"] } },
  });
  const deliveries = await db.order.count({
    where: {
      courier: { userId },
      status: {
        in: ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM"],
      },
    },
  });
  const tickets = await db.ticket.count({
    where: {
      buyerUserId: userId,
      status: "PAID",
      event: { endsAt: { gt: now }, status: { not: "CANCELLED" } },
    },
  });
  const pockets = wallet
    ? (["USD", "CDF", "KW"] as const).filter(
        (currency) => walletCents(wallet, currency) > 0,
      ).length
    : 0;

  const all: DeletionTodo[] = [
    { code: "orders", count: orders, blocking: true },
    { code: "issues", count: issues, blocking: true },
    { code: "wallet", count: pockets, blocking: true },
    { code: "payments", count: withdrawals + movements + refundsPending, blocking: true },
    { code: "shopOrders", count: shopOrders, blocking: true },
    { code: "events", count: events, blocking: true },
    { code: "deliveries", count: deliveries, blocking: true },
    { code: "shop", count: shops, blocking: false },
    { code: "tickets", count: tickets, blocking: false },
  ];
  return all.filter((todo) => todo.count > 0);
}

/** Numéro tel qu'il peut être écrit dans les journaux d'envoi. */
function phoneVariants(phones: (string | null | undefined)[]) {
  const out = new Set<string>();
  for (const phone of phones) {
    const digits = phone?.replace(/\D/g, "") ?? "";
    if (digits.length < 8) continue;
    out.add(phone!.trim());
    out.add(digits);
    out.add(`+${digits}`);
  }
  return [...out];
}

/** Comptes sans aucune trace à garder : la ligne peut disparaître. */
async function hasHistory(userId: string, db: Db) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      wallet: { select: { _count: { select: { transactions: true } } } },
      courierProfile: { select: { id: true } },
      _count: {
        select: {
          orders: true,
          creatorSales: true,
          ticketsBought: true,
          movementsPaid: true,
          movementsReceived: true,
          withdrawals: true,
          giftsSent: true,
          giftsReceived: true,
          eventsCreated: true,
          eventsOrganized: true,
          shipDealsBought: true,
          shipDealsSold: true,
          ownedShops: true,
        },
      },
    },
  });
  return (
    Boolean(user.courierProfile) ||
    (user.wallet?._count.transactions ?? 0) > 0 ||
    Object.values(user._count).some((count) => count > 0)
  );
}

/** Article absent de tout historique d'achat : il peut disparaître. */
const NEVER_SOLD = {
  orders: { none: {} },
  shipDeals: { none: {} },
} satisfies Prisma.ProductWhereInput;

/** Fichiers envoyés par l'utilisateur, à effacer du disque après la base. */
async function collectFiles(userId: string, db: Db) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      image: true,
      sellerKyc: {
        select: { idFrontUrl: true, idBackUrl: true, selfieUrl: true },
      },
      courierProfile: {
        select: { passportPhotoUrl: true, idFrontUrl: true, idBackUrl: true },
      },
      wantedRequests: { select: { images: true } },
      soundtracks: { select: { audioUrl: true } },
      shopStories: { select: { mediaUrl: true } },
      livesHosted: { select: { backdropUrl: true } },
      ownedShops: {
        select: {
          logoUrl: true,
          stories: { select: { mediaUrl: true } },
          products: { where: NEVER_SOLD, select: { images: true } },
        },
      },
    },
  });
  const urls = [
    user.image,
    ...Object.values(user.sellerKyc ?? {}),
    ...Object.values(user.courierProfile ?? {}),
    ...user.wantedRequests.flatMap((row) => row.images),
    ...user.soundtracks.map((row) => row.audioUrl),
    ...user.shopStories.map((row) => row.mediaUrl),
    ...user.livesHosted.map((row) => row.backdropUrl),
    ...user.ownedShops.flatMap((shop) => [
      shop.logoUrl,
      ...shop.stories.map((row) => row.mediaUrl),
      ...shop.products.flatMap((row) => row.images),
    ]),
  ].filter((url): url is string => Boolean(url));
  // L'envoi d'une vidéo crée aussi son affiche « <id>.jpg ».
  const posters = urls
    .filter((url) => /\.(mp4|mov|webm)$/i.test(url))
    .map((url) => url.replace(/\.\w+$/, ".jpg"));
  return [...new Set([...urls, ...posters])];
}

/**
 * Le profil accepte n'importe quel chemin d'upload : sans ce contrôle, un
 * compte supprimé pourrait emporter la photo d'un produit d'un autre vendeur.
 */
async function isFileStillUsed(relative: string) {
  const urls = [
    ...new Set([
      relative,
      toPublicUploadPath(relative),
      `/uploads/${relative}`,
      `/api/uploads/${relative}`,
    ]),
  ];
  const one = { in: urls };
  const many = { hasSome: urls };
  const hits = await Promise.all([
    prisma.user.count({ where: { image: one } }),
    prisma.product.count({ where: { images: many } }),
    prisma.shop.count({ where: { logoUrl: one } }),
    prisma.shopStory.count({ where: { mediaUrl: one } }),
    prisma.event.count({ where: { imageUrl: one } }),
    prisma.brandCampaign.count({ where: { mediaUrl: one } }),
    prisma.wantedRequest.count({ where: { images: many } }),
    prisma.wantedOffer.count({ where: { images: many } }),
    prisma.soundtrack.count({ where: { audioUrl: one } }),
    prisma.creatorLive.count({ where: { backdropUrl: one } }),
    prisma.deliveryProof.count({ where: { url: one } }),
    prisma.deliveryIncident.count({ where: { photoUrl: one } }),
    prisma.sellerKyc.count({
      where: {
        OR: [{ idFrontUrl: one }, { idBackUrl: one }, { selfieUrl: one }],
      },
    }),
    prisma.courier.count({
      where: {
        OR: [
          { passportPhotoUrl: one },
          { idFrontUrl: one },
          { idBackUrl: one },
        ],
      },
    }),
  ]);
  return hits.some((count) => count > 0);
}

async function deleteFiles(urls: string[]) {
  for (const url of urls) {
    const relative = relativeUploadPathFromUrl(url);
    if (!relative) continue;
    if (await isFileStillUsed(relative)) continue;
    await deleteUploadByPublicUrl(url);
  }
}

/** Journaux hors relation Prisma : ils ne suivent pas la suppression. */
async function scrubLogs(
  tx: Prisma.TransactionClient,
  input: { userId: string; email: string; phones: string[] },
) {
  if (input.phones.length > 0) {
    await tx.notificationLog.updateMany({
      where: { toPhone: { in: input.phones } },
      data: { toPhone: DELETED_VALUE, body: "" },
    });
  }
  await tx.verification.deleteMany({
    where: {
      identifier: {
        in: [
          emailClaimIdentifier(input.userId),
          emailClaimAttemptsIdentifier(input.userId),
          passwordResetIdentifier(input.userId),
          passwordResetAttemptsIdentifier(input.userId),
          passwordForceChangeIdentifier(input.userId),
          input.email,
        ],
      },
    },
  });
  await tx.invitation.deleteMany({ where: { email: input.email } });
  await tx.liveViewerPresence.deleteMany({ where: { userId: input.userId } });
}

/**
 * Ferme les boutiques du vendeur. Nom et articles vendus restent : ils servent
 * aux acheteurs pour retrouver leurs commandes.
 */
async function closeShops(tx: Prisma.TransactionClient, userId: string) {
  const shop = { ownerUserId: userId };
  await tx.shopStory.deleteMany({ where: { shop } });
  await tx.product.deleteMany({ where: { shop, ...NEVER_SOLD } });
  await tx.product.updateMany({ where: { shop }, data: { status: "HIDDEN" } });
  await tx.shop.updateMany({
    where: shop,
    data: {
      isActive: false,
      description: null,
      logoUrl: null,
      contactPhone: null,
      contactEmail: null,
      tiktokUrl: null,
      facebookUrl: null,
      instagramUrl: null,
      xUrl: null,
    },
  });
}

/**
 * Garde commandes, billets et écritures, sans rien qui désigne la personne.
 * Tout le reste est effacé.
 */
async function anonymize(
  tx: Prisma.TransactionClient,
  userId: string,
  actorUserId: string,
) {
  const mine = { where: { userId } };

  await closeShops(tx, userId);

  // Connexion, appareils, identité
  await tx.account.deleteMany(mine);
  await tx.member.deleteMany(mine);
  await tx.sellerKyc.deleteMany(mine);
  await tx.userMoneyContact.deleteMany(mine);
  await tx.externalConnection.deleteMany(mine);
  await tx.importJob.deleteMany(mine);
  await tx.pushDevice.deleteMany(mine);
  await tx.financialPin.deleteMany(mine);
  await tx.paymentChallenge.deleteMany(mine);
  await tx.trustedDevice.deleteMany(mine);
  await tx.notificationJob.deleteMany(mine);
  await tx.notificationPreference.deleteMany(mine);
  await tx.appNotice.deleteMany(mine);
  await tx.idempotentOperation.deleteMany(mine);
  await tx.mediaReview.deleteMany(mine);
  await tx.mediaModerationEvent.deleteMany(mine);

  // Goûts, activité, personnalisation
  await tx.cartItem.deleteMany(mine);
  await tx.productLike.deleteMany(mine);
  await tx.productFavorite.deleteMany(mine);
  await tx.productShare.deleteMany(mine);
  await tx.productCreatorShare.deleteMany(mine);
  await tx.productDwell.deleteMany(mine);
  await tx.productSheetVisit.deleteMany(mine);
  await tx.shopFollow.deleteMany(mine);
  await tx.userFollow.deleteMany({
    where: { OR: [{ followerId: userId }, { creatorId: userId }] },
  });
  await tx.commerceFunnelEvent.updateMany({ ...mine, data: { userId: null } });
  await tx.cisConsent.deleteMany(mine);
  await tx.cisEvent.deleteMany(mine);
  await tx.cisPreference.deleteMany(mine);
  await tx.cisRecommendation.deleteMany(mine);
  await tx.userActivityDay.deleteMany(mine);
  await tx.accountBadge.deleteMany(mine);
  await tx.userMissionProgress.deleteMany(mine);
  await tx.rewardGrant.deleteMany(mine);
  await tx.challengeCompletion.deleteMany(mine);

  // Publications
  await tx.productComment.deleteMany(mine);
  await tx.productCommentRead.deleteMany(mine);
  await tx.liveChatMessage.deleteMany(mine);
  await tx.liveGuest.deleteMany(mine);
  await tx.soundtrack.deleteMany(mine);
  await tx.shopStory.deleteMany({ where: { authorUserId: userId } });
  await tx.creatorLive.updateMany({
    where: { userId, endedAt: null },
    data: { status: "ENDED", endedAt: new Date(), endReason: "host" },
  });
  await tx.creatorLive.updateMany({
    ...mine,
    data: { title: "Live", backdropUrl: null, overlays: [] },
  });
  const needs = [
    ...(await tx.wantedRequest.findMany({
      where: { buyerId: userId, needId: { not: null } },
      select: { needId: true },
    })),
    ...(await tx.wantedInterest.findMany({ ...mine, select: { needId: true } })),
  ];
  await tx.wantedInterest.deleteMany(mine);
  await tx.wantedRequest.deleteMany({
    where: { buyerId: userId, status: { not: "MATCHED" } },
  });
  await refreshNeeds(tx, needs.map((row) => row.needId));
  await tx.wantedRequest.updateMany({
    where: { buyerId: userId },
    data: {
      title: DELETED_ACCOUNT_NAME,
      description: null,
      images: [],
      commune: null,
      quartier: null,
      avenue: null,
    },
  });
  await tx.wantedOffer.updateMany({
    where: { sellerUserId: userId, status: "PENDING" },
    data: { status: "DECLINED" },
  });
  await tx.shipDeal.updateMany({
    where: {
      OR: [{ sellerUserId: userId }, { buyerUserId: userId }],
      status: { in: ["DRAFT", "PENDING", "COUNTERED", "ACCEPTED"] },
    },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });
  await tx.wantedOffer.updateMany({
    where: { sellerUserId: userId },
    data: {
      message: null,
      sellerPhone: null,
      sellerAddress: null,
      sellerCommune: null,
      sellerQuartier: null,
      sellerAvenue: null,
      sellerLat: null,
      sellerLng: null,
    },
  });

  // Messages : les siens partent ; un fil lié à une offre payée reste vide.
  await tx.message.deleteMany({ where: { senderId: userId } });
  await tx.conversation.deleteMany({
    where: { buyerId: userId, shipDeals: { none: {} } },
  });
  await tx.conversation.updateMany({
    where: { buyerId: userId },
    data: { buyerDeletedAt: new Date() },
  });
  await tx.shipDealNegotiation.updateMany({
    where: { actorUserId: userId },
    data: { note: null },
  });

  // Historique conservé, sans coordonnées
  await tx.order.updateMany({
    where: { buyerId: userId },
    data: {
      contactPhone: null,
      deliveryAddress: null,
      deliveryQuartier: null,
      deliveryAvenue: null,
      deliveryParcelle: null,
      deliveryLat: null,
      deliveryLng: null,
    },
  });
  await tx.moneyMovement.updateMany({
    where: { payerUserId: userId },
    data: { phone: null },
  });
  await tx.walletTransaction.updateMany({
    where: { wallet: { userId } },
    data: { phone: null },
  });
  await tx.withdrawal.updateMany({ ...mine, data: { phone: DELETED_VALUE } });
  // Le journal des changements de contact recopie numéros et e-mails.
  await tx.securityEvent.deleteMany({ where: { userId, type: "contact_changed" } });
  await tx.paymentAudit.updateMany({
    where: { actorUserId: userId },
    data: { ip: null },
  });
  // Les métadonnées de paiement recopient le téléphone et le nom du bénéficiaire.
  await tx.$executeRaw`
    UPDATE "wallet_transaction" SET "metadata" = "metadata" - 'phone'
    WHERE jsonb_typeof("metadata") = 'object'
      AND "walletId" IN (SELECT "id" FROM "wallet" WHERE "userId" = ${userId})`;
  await tx.$executeRaw`
    UPDATE "wallet_transaction" SET "metadata" = "metadata" - 'beneficiaryName'
    WHERE "metadata"->>'beneficiaryUserId' = ${userId}`;
  await tx.$executeRaw`
    UPDATE "money_movement" SET "metadata" = "metadata" - 'beneficiaryName'
    WHERE "beneficiaryUserId" = ${userId} AND jsonb_typeof("metadata") = 'object'`;
  await tx.event.updateMany({
    where: { organizerUserId: userId },
    data: { organizerName: DELETED_ACCOUNT_NAME },
  });
  await tx.courier.updateMany({
    ...mine,
    data: {
      name: DELETED_ACCOUNT_NAME,
      firstName: null,
      lastName: null,
      postnom: null,
      phone: DELETED_VALUE,
      email: null,
      address: null,
      passportPhotoUrl: null,
      idFrontUrl: null,
      idBackUrl: null,
      lastLat: null,
      lastLng: null,
      isAvailable: false,
      archivedAt: new Date(),
      archivedReason: DELETED_ACCOUNT_NAME,
    },
  });

  await tx.user.update({
    where: { id: userId },
    data: {
      name: DELETED_ACCOUNT_NAME,
      // Domaine « .invalid » : jamais routable, donc jamais d'e-mail envoyé.
      email: `${userId}@deleted.placeholder.invalid`.toLowerCase(),
      emailVerified: false,
      phone: null,
      birthDate: null,
      countryCode: null,
      image: null,
      liveAccessGrantedAt: null,
      liveAccessGrantedBy: null,
      disabledAt: new Date(),
      disabledReason: DELETED_ACCOUNT_NAME,
    },
  });
  await tx.accountDeletionRequest.upsert({
    where: { userId },
    create: {
      userId,
      status: "DONE",
      processedAt: new Date(),
      processedById: actorUserId,
    },
    update: {
      status: "DONE",
      processedAt: new Date(),
      processedById: actorUserId,
    },
  });
}

/**
 * Supprime un compte : effacement complet s'il n'a aucun historique, sinon
 * anonymisation. Lève AccountDeletionBlockedError s'il reste quelque chose
 * d'ouvert (argent, commande, litige).
 */
export async function deleteAccount(input: {
  userId: string;
  actorUserId: string;
}) {
  const { userId, actorUserId } = input;
  const result = await prisma.$transaction(
    async (tx) => {
      // Sessions d'abord : plus aucune action du compte pendant le contrôle.
      await tx.session.deleteMany({ where: { userId } });
      const user = await tx.user.update({
        where: { id: userId },
        data: { disabledAt: new Date() },
        select: {
          name: true,
          email: true,
          phone: true,
          moneyContacts: { select: { phone: true } },
        },
      });
      const blocking = (await getDeletionTodos(userId, tx)).filter(
        (todo) => todo.blocking,
      );
      if (blocking.length > 0) throw new AccountDeletionBlockedError(blocking);

      const files = await collectFiles(userId, tx);
      const keep = await hasHistory(userId, tx);
      await scrubLogs(tx, {
        userId,
        email: user.email,
        phones: phoneVariants([
          user.phone,
          ...user.moneyContacts.map((row) => row.phone),
        ]),
      });
      if (keep) await anonymize(tx, userId, actorUserId);
      else await tx.user.delete({ where: { id: userId } });

      return {
        mode: keep ? ("anonymized" as const) : ("deleted" as const),
        name: user.name,
        email: hasRealEmail(user.email) ? user.email : null,
        files,
      };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  try {
    await deleteFiles(result.files);
  } catch (error) {
    // La base est déjà à jour : un fichier orphelin ne doit pas faire échouer.
    console.error("[account-deletion] files", error);
  }
  return { mode: result.mode, name: result.name, email: result.email };
}
