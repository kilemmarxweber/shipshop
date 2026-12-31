/**
 * Étiquette colis et scan de retrait en boutique (ShipDelivery).
 *
 * 1. La boutique prépare le colis et affiche ou imprime l'étiquette
 *    (`prepareParcelLabel`). Le livreur assigné est prévenu une seule fois.
 * 2. Le livreur scanne le QR, ou saisit la référence, puis confirme
 *    (`scanParcel`). Le retrait passe par `applyCourierAction("pickup")` :
 *    même machine d'états, même verrou, mêmes notifications.
 */

import { Prisma } from "@/generated/prisma/client";
import { mediaCoverUrl } from "@/lib/media";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";
import { collectScan } from "@/lib/shipments/collect-run";
import { normalizeUserLocale } from "@/lib/user-locale";
import { cleanEventNote } from "./event-note";
import { TRANSFERABLE } from "./mission-actions";
import { tell } from "@/lib/supervision/notify";
import { recordAction } from "@/lib/supervision/service";
import { renderDeliveryMessage } from "./messages";
import {
  newParcelCode,
  newParcelToken,
  parcelQrPayload,
  parseParcelScan,
} from "./parcel";
import { DeliveryError, applyCourierAction, courierForUser } from "./service";
import { canTransition, currentStage, stageRank } from "./stages";

const CANCELLED_STATUSES = new Set(["CANCELLED", "REFUNDED"]);

type LabelRow = {
  token: string;
  code: string;
  readyAt: Date | null;
  scannedAt: Date | null;
  scanMethod: string | null;
  createdAt: Date;
};

/** Vue boutique : le jeton n'y figure que sous forme de contenu du QR. */
export function staffLabelView(label: LabelRow) {
  return {
    code: label.code,
    qrPayload: parcelQrPayload(label.token),
    readyAt: label.readyAt,
    scannedAt: label.scannedAt,
    scanMethod: label.scanMethod,
    createdAt: label.createdAt,
  };
}

const orderForLabel = {
  id: true,
  status: true,
  fulfillmentType: true,
  deliveryStage: true,
  courierId: true,
  shopId: true,
  handoverId: true,
  courierPickedUpAt: true,
  returnedAt: true,
  parcelLabel: true,
  courier: { select: { userId: true } },
  collectMission: { select: { courierId: true, refundedAt: true } },
  handover: {
    select: { shipment: { select: { partner: { select: { companyId: true } } } } },
  },
} satisfies Prisma.OrderSelect;

type OrderForLabel = Prisma.OrderGetPayload<{ select: typeof orderForLabel }>;

/** Peut-on (encore) préparer une étiquette pour cette commande ? */
export function labelBlocker(
  order: Pick<
    OrderForLabel,
    "fulfillmentType" | "status" | "deliveryStage" | "courierId" | "courierPickedUpAt" | "handover"
  >,
) {
  if (order.fulfillmentType !== "DELIVERY") {
    return { code: "NOT_DELIVERY", message: "Cette commande n'est pas une livraison" };
  }
  const stage = currentStage(order);
  if (CANCELLED_STATUSES.has(order.status) || stage === "CANCELLED") {
    return { code: "ORDER_CANCELLED", message: "Commande annulée" };
  }
  // Entre villes, « en route » désigne le transporteur : aucun livreur encore.
  const carried = order.handover?.shipment && !order.courierId;
  if (order.courierPickedUpAt || (!carried && stageRank(stage) >= stageRank("PICKED_UP"))) {
    return { code: "ALREADY_PICKED_UP", message: "Le colis a déjà été récupéré" };
  }
  return null;
}

export async function loadOrderForLabel(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, select: orderForLabel }),
  );
}

/**
 * Crée l'étiquette si besoin et marque le colis prêt. Idempotent : un second
 * appel renvoie la même étiquette, sans nouvelle notification.
 */
export async function prepareParcelLabel(input: {
  order: OrderForLabel;
  userId: string;
  ready: boolean;
  /** False : cet article seul (la boutique compose elle-même le colis). */
  together?: boolean;
}) {
  const { order } = input;
  let label = order.parcelLabel;
  if (!label) {
    const blocker = labelBlocker(order);
    if (blocker) throw new DeliveryError(blocker.message, 409, blocker.code);
    if (input.together !== false) label = await createSharedLabels(order, input.userId, input.ready);
    for (let attempt = 0; attempt < 4 && !label; attempt += 1) {
      try {
        label = await withDbRetry(() =>
          prisma.parcelLabel.create({
            data: {
              orderId: order.id,
              token: newParcelToken(),
              code: newParcelCode(),
              readyByUserId: input.userId,
              readyAt: input.ready ? new Date() : null,
            },
          }),
        );
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== "P2002"
        ) {
          throw error;
        }
        // Collision de code (rare) ou création concurrente de la même étiquette.
        label = await prisma.parcelLabel.findUnique({ where: { orderId: order.id } });
      }
    }
    if (!label) throw new DeliveryError("Étiquette impossible à créer, réessayez", 503);
    if (label.readyAt) await notifyCourierParcelReady(order.id);
    return label;
  }
  if (input.ready && !label.readyAt && !label.scannedAt) {
    const blocker = labelBlocker(order);
    if (blocker) throw new DeliveryError(blocker.message, 409, blocker.code);
    const now = new Date();
    const marked = await withDbRetry(() =>
      prisma.parcelLabel.updateMany({
        where: { id: label!.id, readyAt: null },
        data: { readyAt: now, readyByUserId: input.userId },
      }),
    );
    label = { ...label, readyAt: now, readyByUserId: input.userId };
    if (label.groupId) {
      const groupId = label.groupId;
      await withDbRetry(() =>
        prisma.parcelLabel.updateMany({
          where: { groupId, readyAt: null, scannedAt: null },
          data: { readyAt: now, readyByUserId: input.userId },
        }),
      );
    }
    if (marked.count === 1) await notifyCourierParcelReady(order.id);
  }
  return label;
}

async function notifyCourierParcelReady(orderId: string) {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        product: { select: { title: true } },
        shop: { select: { name: true } },
        courier: { select: { id: true, userId: true, user: { select: { locale: true } } } },
      },
    }),
  );
  const courierUserId = order?.courier?.userId;
  if (!order || !courierUserId) return;
  const msg = renderDeliveryMessage(
    "COURIER_PARCEL_READY",
    { shop: order.shop.name, product: order.product.title },
    normalizeUserLocale(order.courier?.user?.locale),
  );
  await enqueueNotificationSafe({
    userId: courierUserId,
    eventType: "COURIER_PARCEL_READY",
    category: "delivery",
    priority: "high",
    title: msg.title,
    body: msg.body,
    href: "/courier",
    data: { orderId: order.id },
    dedupeKey: `dlv-courier:${order.id}:parcel-ready:${order.courier?.id}`,
  });
}

// ─── Colis à plusieurs articles ──────────────────────────────────

/**
 * Entre villes, les articles d'une boutique voyagent ensemble (le panier fait
 * une commande par unité) : la première préparation donne une seule étiquette à
 * tous ceux qui n'en ont pas encore. Null : rien à regrouper.
 */
async function createSharedLabels(order: OrderForLabel, userId: string, ready: boolean) {
  if (!order.handover?.shipment) return null;
  const rows = (await parcelCandidates(order)).filter((row) => !row.parcelLabel);
  if (rows.length < 2 || !rows.some((row) => row.id === order.id)) return null;
  const groupId = newParcelToken();
  const readyAt = ready ? new Date() : null;
  // Un seul envoi, et les doublons ignorés : deux appuis ne créent pas deux colis.
  await withDbRetry(() =>
    prisma.parcelLabel.createMany({
      data: rows.map((row) => ({
        orderId: row.id,
        token: newParcelToken(),
        code: newParcelCode(),
        readyByUserId: userId,
        readyAt,
        groupId,
      })),
      skipDuplicates: true,
    }),
  );
  return withDbRetry(() => prisma.parcelLabel.findUnique({ where: { orderId: order.id } }));
}

/** Articles de la même boutique, du même achat et du même livreur, encore sur place. */
async function parcelCandidates(order: OrderForLabel) {
  if (!order.handoverId) return [];
  return withDbRetry(() =>
    prisma.order.findMany({
      where: {
        handoverId: order.handoverId,
        shopId: order.shopId,
        courierId: order.courierId,
        fulfillmentType: "DELIVERY",
        courierPickedUpAt: null,
        status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] },
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        quantity: true,
        optionColor: true,
        optionSize: true,
        product: { select: { title: true } },
        parcelLabel: { select: { groupId: true } },
      },
    }),
  );
}

/** Contenu possible du colis et historique, pour la boutique. */
export async function parcelContents(order: OrderForLabel) {
  const groupId = order.parcelLabel?.groupId ?? null;
  const [candidates, members] = await Promise.all([
    parcelCandidates(order),
    groupId
      ? withDbRetry(() => prisma.parcelLabel.findMany({ where: { groupId }, select: { orderId: true } }))
      : Promise.resolve([{ orderId: order.id }]),
  ]);
  const inParcel = new Set(members.map((row) => row.orderId));
  // Entre villes, sans étiquette : montrer ce que « Marquer prêt » mettra dedans.
  if (order.handover?.shipment && !order.parcelLabel) {
    for (const row of candidates) if (!row.parcelLabel) inParcel.add(row.id);
  }
  const history = await withDbRetry(() =>
    prisma.deliveryEvent.findMany({
      where: { orderId: { in: [...inParcel] }, note: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { createdAt: true, note: true },
    }),
  );
  return {
    items: candidates.map((row) => ({
      orderId: row.id,
      title: row.product.title,
      quantity: row.quantity,
      options: [row.optionColor, row.optionSize].filter(Boolean).join(" · ") || null,
      inParcel: inParcel.has(row.id),
    })),
    history: history.map((event) => ({ ...event, note: event.note && cleanEventNote(event.note) })),
  };
}

/**
 * La boutique choisit les articles emballés avec celui-ci. Tout colis dont le
 * contenu change redevient « à préparer » : la boutique le confirme de nouveau.
 */
export async function setParcelContents(input: { order: OrderForLabel; userId: string; orderIds: string[] }) {
  const { order, userId } = input;
  const blocker = labelBlocker(order);
  if (blocker) throw new DeliveryError(blocker.message, 409, blocker.code);
  const candidates = await parcelCandidates(order);
  const allowed = new Set(candidates.map((row) => row.id));
  const wanted = [...new Set([order.id, ...input.orderIds])];
  if (wanted.some((id) => !allowed.has(id))) {
    throw new DeliveryError(
      "Ces articles ne peuvent pas voyager ensemble (autre livreur, autre achat ou déjà partis)",
      409,
      "PARCEL_MIX",
    );
  }
  for (const id of wanted) {
    const row = id === order.id ? order : await loadOrderForLabel(id);
    if (row && !row.parcelLabel) await prepareParcelLabel({ order: row, userId, ready: false, together: false });
  }

  await prisma.$transaction(async (tx) => {
    const selected = await tx.parcelLabel.findMany({ where: { orderId: { in: wanted } } });
    const oldGroups = [...new Set(selected.map((row) => row.groupId).filter((id): id is string => Boolean(id)))];
    const others = await tx.parcelLabel.findMany({
      where: { groupId: { in: oldGroups }, orderId: { notIn: wanted } },
    });
    const own = selected.find((row) => row.orderId === order.id)?.groupId;
    const unchanged =
      wanted.length === 1
        ? !own
        : Boolean(own) && selected.every((row) => row.groupId === own) && !others.some((row) => row.groupId === own);
    if (unchanged) return;

    const groupId = wanted.length > 1 ? newParcelToken() : null;
    const claimed = await tx.parcelLabel.updateMany({
      where: { orderId: { in: wanted }, scannedAt: null },
      data: { groupId, readyAt: null },
    });
    if (claimed.count !== wanted.length) {
      throw new DeliveryError("Un de ces colis a déjà été récupéré", 409, "ALREADY_PICKED_UP");
    }
    // Ce qui reste d'un ancien colis : seul, il n'est plus un groupe.
    for (const old of oldGroups) {
      const left = others.filter((row) => row.groupId === old);
      await tx.parcelLabel.updateMany({
        where: { id: { in: left.map((row) => row.id) }, scannedAt: null },
        data: { readyAt: null, ...(left.length < 2 || own === old ? { groupId: null } : {}) },
      });
    }
    const touched = [...wanted, ...others.map((row) => row.orderId)];
    const rows = await tx.order.findMany({ where: { id: { in: touched } }, select: { id: true, status: true } });
    await tx.deliveryEvent.createMany({
      data: rows.map((row) => ({
        orderId: row.id,
        status: row.status,
        actorUserId: userId,
        note:
          wanted.includes(row.id) && wanted.length > 1
            ? `Emballé dans un colis de ${wanted.length} articles`
            : "Contenu du colis modifié : article à part",
      })),
    });
  });
}

const memberOrder = {
  id: true,
  status: true,
  fulfillmentType: true,
  deliveryStage: true,
  courierId: true,
  missionId: true,
  shopId: true,
  quantity: true,
  courierPickedUpAt: true,
  returnedAt: true,
  deliveryCommune: true,
  deliveryQuartier: true,
  deliveryCity: true,
  product: { select: { title: true, images: true } },
  shop: { select: { name: true } },
  buyer: { select: { name: true } },
} satisfies Prisma.OrderSelect;

// ─── Scan livreur ────────────────────────────────────────────────

export type ScanSummary = {
  orderId: string;
  reference: string;
  parcelCode: string;
  shopName: string;
  product: { title: string; image: string | null };
  quantity: number;
  /** Articles du colis (un seul, sauf colis groupé). */
  items: { title: string; quantity: number }[];
  destination: string | null;
  buyerFirstName: string | null;
};

/**
 * Vérifie un scan du livreur, puis (confirm) enregistre le retrait.
 * Ordre des refus : format, inconnu, autre livreur, annulée, déjà récupéré,
 * pas prêt, étape incompatible.
 */
export async function scanParcel(input: {
  userId: string;
  scan: string;
  confirm: boolean;
  proofUrl?: string | null;
  note?: string | null;
  lat?: number | null;
  lng?: number | null;
}) {
  const parsed = parseParcelScan(input.scan);
  if (!parsed) {
    throw new DeliveryError("Code colis invalide", 400, "PARCEL_INVALID");
  }
  if (parsed.kind === "handover") {
    throw new DeliveryError(
      "C'est le QR de remise du client. Scannez l'étiquette collée sur le colis.",
      400,
      "WRONG_QR",
    );
  }
  const courier = await courierForUser(input.userId);
  const label = await withDbRetry(() =>
    prisma.parcelLabel.findUnique({
      where: parsed.kind === "token" ? { token: parsed.token } : { code: parsed.code },
      include: { order: { select: memberOrder } },
    }),
  );
  if (!label) {
    throw new DeliveryError("Colis inconnu", 404, "PARCEL_UNKNOWN");
  }
  // Rien sur la commande d'un autre livreur : ni produit, ni adresse.
  if (label.order.courierId !== courier.id) {
    // Colis d'une collecte entre boutiques, ou transfert confié à ce livreur.
    const other =
      (await collectScan({ userId: input.userId, scan: input.scan, confirm: input.confirm })) ??
      (await takeOver({ courier, label, userId: input.userId, confirm: input.confirm, method: parsed.kind }));
    if (other) return other;
    throw new DeliveryError(
      "Ce colis n'est pas attribué à votre course",
      403,
      "NOT_YOUR_PARCEL",
    );
  }
  const groupId = label.groupId;
  const members = groupId
    ? await withDbRetry(() =>
        prisma.parcelLabel.findMany({
          where: { groupId },
          orderBy: { createdAt: "asc" },
          include: { order: { select: memberOrder } },
        }),
      )
    : [label];
  const active = members.filter(
    (row) => !CANCELLED_STATUSES.has(row.order.status) && currentStage(row.order) !== "CANCELLED",
  );
  if (active.length === 0) {
    throw new DeliveryError("Commande annulée : ne prenez pas ce colis", 409, "ORDER_CANCELLED");
  }
  const pending = active.filter((row) => !row.scannedAt && stageRank(currentStage(row.order)) < stageRank("PICKED_UP"));
  if (pending.length === 0) {
    throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP", {
      byYou: active.every((row) => row.scannedByCourierId === courier.id || !row.scannedByCourierId),
      orderId: active[0]!.order.id,
    });
  }
  if (pending.some((row) => row.order.courierId !== courier.id)) {
    throw new DeliveryError(
      "Ce colis mélange les courses de deux livreurs : le Business doit le refaire",
      409,
      "PARCEL_MIX",
    );
  }
  if (pending.some((row) => !row.readyAt)) {
    throw new DeliveryError(
      "Le Business n'a pas encore indiqué que le colis est prêt",
      409,
      "NOT_READY",
    );
  }
  if (
    pending.some(
      (row) => row.order.fulfillmentType !== "DELIVERY" || !canTransition(currentStage(row.order), "pickup"),
    )
  ) {
    throw new DeliveryError("Retrait impossible à cette étape", 409, "WRONG_STAGE");
  }

  const order = pending[0]!.order;
  const summary: ScanSummary = {
    orderId: order.id,
    reference: order.id.slice(-8).toUpperCase(),
    parcelCode: label.code,
    shopName: order.shop.name,
    product: { title: order.product.title, image: mediaCoverUrl(order.product.images) },
    quantity: pending.reduce((sum, row) => sum + row.order.quantity, 0),
    items: pending.map((row) => ({ title: row.order.product.title, quantity: row.order.quantity })),
    destination:
      [order.deliveryQuartier, order.deliveryCommune, order.deliveryCity]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(", ") || null,
    buyerFirstName: order.buyer.name?.trim().split(/\s+/)[0] ?? null,
  };
  if (!input.confirm) return { step: "verify" as const, parcel: summary };

  try {
    // Un retrait par article : interrompu, un nouveau scan finit le colis.
    let result!: Awaited<ReturnType<typeof applyCourierAction>>;
    for (const row of pending) {
      result = await applyCourierAction({
        userId: input.userId,
        orderId: row.order.id,
        action: "pickup",
        note: input.note,
        proofUrl: input.proofUrl,
        lat: input.lat,
        lng: input.lng,
        pickupScan: {
          labelId: row.id,
          method: parsed.kind === "token" ? "QR" : "CODE",
          parcelCode: row.code,
        },
      });
    }
    return { step: "confirmed" as const, parcel: summary, ...result };
  } catch (error) {
    // Deux confirmations croisées (double tap, réseau relancé) : la seconde
    // perd le verrou. Si la première a enregistré ce livreur, c'est un succès.
    if (error instanceof DeliveryError && error.status === 409 && !error.code) {
      const fresh = await withDbRetry(() =>
        prisma.parcelLabel.findUnique({
          where: { id: pending[0]!.id },
          select: { scannedByCourierId: true },
        }),
      );
      if (fresh?.scannedByCourierId === courier.id) {
        throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP", {
          byYou: true,
          orderId: order.id,
        });
      }
    }
    throw error;
  }
}

/**
 * Transfert : le nouveau livreur de la mission reprend un colis déjà en route
 * en le scannant. Jusque-là, il reste sous la responsabilité du premier. Null :
 * aucun transfert vers ce livreur.
 */
async function takeOver(input: {
  courier: { id: string; name: string };
  label: Prisma.ParcelLabelGetPayload<{ include: { order: { select: typeof memberOrder } } }>;
  userId: string;
  confirm: boolean;
  method: "token" | "code";
}) {
  const { courier, label, userId } = input;
  const missionId = label.order.missionId;
  if (!missionId) return null;
  const mission = await withDbRetry(() =>
    prisma.deliveryMission.findUnique({ where: { id: missionId }, select: { courierId: true } }),
  );
  if (mission?.courierId !== courier.id) return null;
  const members = label.groupId
    ? await withDbRetry(() =>
        prisma.parcelLabel.findMany({ where: { groupId: label.groupId }, include: { order: { select: memberOrder } } }),
      )
    : [label];
  const moving = members.filter(
    (row) =>
      row.order.courierPickedUpAt &&
      !row.order.returnedAt &&
      row.order.courierId !== courier.id &&
      TRANSFERABLE.has(currentStage(row.order)),
  );
  if (!moving.length) return null;
  const order = moving[0]!.order;
  const summary: ScanSummary = {
    orderId: order.id,
    reference: order.id.slice(-8).toUpperCase(),
    parcelCode: label.code,
    shopName: order.shop.name,
    product: { title: order.product.title, image: mediaCoverUrl(order.product.images) },
    quantity: moving.reduce((sum, row) => sum + row.order.quantity, 0),
    items: moving.map((row) => ({ title: row.order.product.title, quantity: row.order.quantity })),
    destination:
      [order.deliveryQuartier, order.deliveryCommune, order.deliveryCity]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(", ") || null,
    buyerFirstName: order.buyer.name?.trim().split(/\s+/)[0] ?? null,
  };
  if (!input.confirm) return { step: "verify" as const, parcel: summary };

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    for (const row of moving) {
      const previous = row.order.courierId;
      // Verrou : deux scans, ou un transfert annulé entre-temps, ne passent pas.
      const taken = await tx.order.updateMany({
        where: { id: row.order.id, courierId: previous, status: { notIn: ["CANCELLED", "REFUNDED"] } },
        data: { courierId: courier.id, courierAcceptedAt: now },
      });
      if (taken.count !== 1) throw new DeliveryError("La course a changé, réessayez", 409);
      await tx.parcelLabel.update({
        where: { id: row.id },
        data: { scannedByCourierId: courier.id, scannedAt: now, scanMethod: input.method === "token" ? "QR" : "CODE" },
      });
      await tx.deliveryEvent.create({
        data: {
          orderId: row.order.id,
          status: row.order.status,
          note: `Colis repris par ${courier.name} (étiquette scannée)`,
          actorUserId: userId,
        },
      });
    }
  });
  await recordTransfer(moving.map((row) => ({ orderId: row.order.id, from: row.order.courierId })), courier, userId).catch(
    (error) => console.error("[supervision] transfer", error),
  );
  for (const row of moving) void notifyOrderEvent(row.order.id, "COURIER_ASSIGNED").catch(console.error);
  return { step: "confirmed" as const, parcel: summary };
}

/** Preuve du passage de main : qui, à qui, où et quand. */
async function recordTransfer(
  rows: { orderId: string; from: string | null }[],
  courier: { id: string; name: string },
  userId: string,
) {
  const [to, previous] = await Promise.all([
    prisma.courier.findUnique({ where: { id: courier.id }, select: { lastLat: true, lastLng: true, companyId: true } }),
    prisma.courier.findMany({
      where: { id: { in: rows.flatMap((row) => row.from ?? []) } },
      select: { id: true, name: true, userId: true },
    }),
  ]);
  for (const row of rows) {
    const from = previous.find((item) => item.id === row.from);
    const note = `Colis remis par ${from?.name ?? "l'ancien livreur"} à ${courier.name} (étiquette scannée et confirmée)`;
    await prisma.deliveryProof.create({
      data: { orderId: row.orderId, kind: "TRANSFER", note, lat: to?.lastLat, lng: to?.lastLng, createdByUserId: userId },
    });
    await recordAction({
      kind: "TRANSFER",
      reason: note,
      actorUserId: userId,
      orderId: row.orderId,
      courierId: courier.id,
      companyId: to?.companyId,
      details: { from: from?.name ?? null, to: courier.name },
    });
  }
  // L'ancien livreur est déchargé : il doit le savoir.
  await tell(
    previous.flatMap((item) => item.userId ?? []),
    `transfer-done:${rows[0]!.orderId}:${courier.id}`,
    "Colis repris",
    `${courier.name} a scanné le colis : vous n'en êtes plus responsable.`,
    "/courier",
  );
}

// ─── Livreur sans l'application ──────────────────────────────────

/**
 * La boutique (ou le partenaire qui détient le colis) scanne l'étiquette pour
 * le remettre au livreur (`out`) ou constater son retour (`back`). Le colis
 * scanné doit être celui de la commande : pas d'échange possible.
 */
export async function recordManualHandoff(input: {
  order: OrderForLabel;
  userId: string;
  direction: "out" | "back";
  scan: string;
}) {
  const { order, userId, direction } = input;
  const courierId = order.courierId;
  if (!courierId) throw new DeliveryError("Choisissez d'abord un livreur", 409);
  if (order.courier?.userId) {
    throw new DeliveryError("Ce livreur scanne lui-même avec son application", 409);
  }
  const label = order.parcelLabel;
  if (!label?.readyAt) {
    throw new DeliveryError("Marquez d'abord le colis prêt", 409, "NOT_READY");
  }
  const parsed = parseParcelScan(input.scan);
  const groupId = label.groupId;
  const labels = groupId
    ? await withDbRetry(() => prisma.parcelLabel.findMany({ where: { groupId } }))
    : [label];
  const matches =
    parsed &&
    labels.some(
      (row) =>
        (parsed.kind === "token" && parsed.token === row.token) ||
        (parsed.kind === "code" && parsed.code === row.code),
    );
  if (!parsed || !matches) {
    throw new DeliveryError("Ce n'est pas l'étiquette de ce colis", 409, "PARCEL_UNKNOWN");
  }
  for (const row of labels) {
    const member = row.orderId === order.id ? order : await loadOrderForLabel(row.orderId);
    if (!member || member.courierId !== courierId || CANCELLED_STATUSES.has(member.status)) continue;
    await handOne({ order: member, label: row, userId, courierId, direction, method: parsed.kind === "token" ? "QR" : "CODE" });
  }
}

async function handOne(input: {
  order: OrderForLabel;
  label: { id: string; code: string };
  userId: string;
  courierId: string;
  direction: "out" | "back";
  method: "QR" | "CODE";
}) {
  const { order, label, userId, courierId, direction, method } = input;
  const act = { userId, orderId: order.id, onBehalfOf: courierId };
  const stage = currentStage(order);
  if (direction === "out") {
    if (!order.courierPickedUpAt) {
      await applyCourierAction({
        ...act,
        action: "pickup",
        note: "Remise au livreur, étiquette scannée",
        pickupScan: {
          labelId: label.id,
          method,
          parcelCode: label.code,
        },
      });
    } else if (stage !== "PICKED_UP") {
      throw new DeliveryError("Ce colis est déjà parti", 409, "ALREADY_PICKED_UP");
    }
    await applyCourierAction({ ...act, action: "start" });
    return;
  }
  if (!order.courierPickedUpAt || order.returnedAt) {
    throw new DeliveryError("Aucun retour à enregistrer pour ce colis", 409);
  }
  if (stage !== "DELIVERY_FAILED") {
    await applyCourierAction({
      ...act,
      action: "fail",
      incidentType: "OTHER",
      note: "Colis rapporté sans remise",
    });
  }
  await applyCourierAction({ ...act, action: "return" });
}
