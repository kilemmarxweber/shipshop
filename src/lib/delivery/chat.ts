/**
 * Discussion d'une livraison. L'acheteur et le livreur de la course
 * s'écrivent ; la société du livreur lit sans écrire. Un livreur retiré de
 * la course (ou sa société) n'y a plus accès : l'accès suit toujours le
 * livreur actuel de la commande.
 */
import { after } from "next/server";
import { publicAppUrl } from "@/lib/email/email-layout";
import { enqueueNotificationSafe, loadPreferences } from "@/lib/notify/engine";
import { messagePreview, pushImageUrl } from "@/lib/notify/routing";
import { prisma, withDbRetry } from "@/lib/prisma";
import { publishChat } from "./chat-events";
import { currentStage, stageRank } from "./stages";
import { mediaCoverUrl } from "@/lib/media";

export type ChatRole = "buyer" | "courier" | "company";

export const CHAT_MAX_LENGTH = 1000;

const CHAT_ORDER = {
  id: true,
  buyerId: true,
  status: true,
  deliveryStage: true,
  courierId: true,
  trackingEndedAt: true,
  fulfillmentType: true,
  product: { select: { title: true, images: true } },
  buyer: { select: { id: true, name: true, image: true } },
  courier: {
    select: {
      id: true,
      name: true,
      firstName: true,
      phone: true,
      userId: true,
      companyId: true,
      user: { select: { image: true } },
    },
  },
} as const;

export function loadChatOrder(orderId: string) {
  return withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId }, select: CHAT_ORDER }),
  );
}

export type ChatOrder = NonNullable<Awaited<ReturnType<typeof loadChatOrder>>>;

/** Sociétés de livraison dont l'utilisateur est responsable ou gestionnaire. */
async function memberCompanyIds(userId: string) {
  const rows = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { userId }, select: { companyId: true } }),
  );
  return rows.map((row) => row.companyId);
}

export async function chatRole(userId: string, order: ChatOrder): Promise<ChatRole | null> {
  if (order.buyerId === userId) return "buyer";
  if (!order.courier) return null;
  if (order.courier.userId === userId) return "courier";
  if (order.courier.companyId && (await memberCompanyIds(userId)).includes(order.courier.companyId)) {
    return "company";
  }
  return null;
}

/**
 * Course en cours : de l'attribution du livreur jusqu'à son arrivée. Même
 * fenêtre que le numéro du livreur dans le suivi.
 */
export function chatOpen(order: ChatOrder) {
  if (order.fulfillmentType !== "DELIVERY" || !order.courier || order.trackingEndedAt) return false;
  const stage = currentStage(order);
  return stageRank(stage) >= stageRank("ASSIGNED") && stageRank(stage) <= stageRank("ARRIVED");
}

/** L'acheteur n'écrit dans l'app qu'à un livreur qui a un compte Kuetu Shop. */
export function canWrite(role: ChatRole, order: ChatOrder) {
  if (role === "company" || !chatOpen(order)) return false;
  return role === "courier" || Boolean(order.courier?.userId);
}

const courierName = (order: ChatOrder) =>
  order.courier ? order.courier.firstName?.trim() || order.courier.name : null;

/** Messages de la course ; ceux de l'autre personne passent en « lus ». */
export async function chatView(order: ChatOrder, role: ChatRole, userId: string) {
  if (role !== "company") {
    const read = await withDbRetry(() =>
      prisma.deliveryMessage.updateMany({
        where: {
          orderId: order.id,
          readAt: null,
          fromRole: role === "buyer" ? "COURIER" : "BUYER",
        },
        data: { readAt: new Date() },
      }),
    );
    // L'autre personne voit « Lu » sans attendre.
    if (read.count > 0) publishChat(order.id);
  }
  const rows = await withDbRetry(() =>
    prisma.deliveryMessage.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, body: true, fromRole: true, senderId: true, readAt: true, createdAt: true },
    }),
  );
  const open = chatOpen(order);
  const writable = canWrite(role, order);
  const last = rows[0];
  return {
    role,
    /** Change à chaque nouveau message, lecture ou ouverture/fermeture. */
    version: [
      rows.length,
      last?.id ?? "-",
      rows.filter((row) => row.readAt).length,
      open ? 1 : 0,
      writable ? 1 : 0,
    ].join("."),
    canWrite: writable,
    open,
    order: {
      id: order.id,
      title: order.product.title,
      image: mediaCoverUrl(order.product.images),
    },
    buyer: { name: order.buyer.name?.trim() || "Client", image: order.buyer.image },
    courier: order.courier
      ? {
          name: courierName(order),
          image: order.courier.user?.image ?? null,
          /** Pas de compte Kuetu Shop : appel, SMS ou WhatsApp seulement. */
          inApp: Boolean(order.courier.userId),
          // Numéro montré à l'acheteur pendant la course seulement.
          phone: open && role === "buyer" ? order.courier.phone : null,
        }
      : null,
    messages: rows.reverse().map((row) => ({
      id: row.id,
      body: row.body,
      from: row.fromRole === "COURIER" ? ("courier" as const) : ("buyer" as const),
      mine: row.senderId === userId,
      readAt: row.readAt,
      createdAt: row.createdAt,
    })),
  };
}

export async function sendChatMessage(
  order: ChatOrder,
  role: "buyer" | "courier",
  userId: string,
  body: string,
) {
  const message = await withDbRetry(() =>
    prisma.deliveryMessage.create({
      data: {
        orderId: order.id,
        senderId: userId,
        fromRole: role === "buyer" ? "BUYER" : "COURIER",
        courierId: order.courier?.id ?? null,
        body,
      },
      select: { id: true, body: true, createdAt: true },
    }),
  );
  publishChat(order.id);
  const run = () =>
    notifyChatMessage(order, role, message.id, body).catch((error) =>
      console.error("[notify] delivery chat", error),
    );
  try {
    after(run);
  } catch {
    void run();
  }
  return message;
}

/** Une notification par message, à l'autre personne seulement. */
async function notifyChatMessage(
  order: ChatOrder,
  role: "buyer" | "courier",
  messageId: string,
  body: string,
) {
  const recipient = role === "buyer" ? order.courier?.userId : order.buyerId;
  if (!recipient) return;
  const prefsOf = await loadPreferences([recipient]);
  const preview = prefsOf(recipient).messagePreview;
  const fromName =
    role === "buyer" ? order.buyer.name?.trim() || "Votre client" : courierName(order) || "Votre livreur";
  const image = pushImageUrl(
    role === "buyer" ? order.buyer.image : (order.courier?.user?.image ?? null),
    publicAppUrl(),
  );
  await enqueueNotificationSafe({
    userId: recipient,
    eventType: "DELIVERY_CHAT_MESSAGE",
    category: "messages",
    priority: "high",
    title: role === "buyer" ? `${fromName} · votre course` : `${fromName} · votre livraison`,
    body: preview ? messagePreview(body, "Nouveau message") : "Nouveau message",
    href: `/orders/${order.id}/chat`,
    data: { orderId: order.id, messageId, ...(image ? { imageUrl: image } : {}) },
    dedupeKey: `dlvmsg:${messageId}:${recipient}`,
    groupKey: `dlvchat-${order.id}`,
    notice: false,
    expiresInMs: 2 * 24 * 3600_000,
  });
}

export type ChatThread = {
  orderId: string;
  role: ChatRole;
  title: string;
  image: string | null;
  /** L'autre personne (pour la société : « client ↔ livreur »). */
  name: string;
  last: { body: string; from: "buyer" | "courier"; createdAt: Date } | null;
  unread: number;
  open: boolean;
};

/** Discussions de livraison de l'utilisateur, la plus récente d'abord. */
export async function listChats(userId: string): Promise<ChatThread[]> {
  const companyIds = await memberCompanyIds(userId);
  const orders = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        deliveryMessages: { some: {} },
        OR: [
          { buyerId: userId },
          { courier: { userId } },
          ...(companyIds.length ? [{ courier: { companyId: { in: companyIds } } }] : []),
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 60,
      select: {
        ...CHAT_ORDER,
        deliveryMessages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { body: true, fromRole: true, createdAt: true },
        },
      },
    }),
  );
  if (!orders.length) return [];
  const unreadRows = await withDbRetry(() =>
    prisma.deliveryMessage.groupBy({
      by: ["orderId", "fromRole"],
      where: { orderId: { in: orders.map((order) => order.id) }, readAt: null },
      _count: { _all: true },
    }),
  );
  const unreadOf = (orderId: string, fromRole: string) =>
    unreadRows.find((row) => row.orderId === orderId && row.fromRole === fromRole)?._count._all ?? 0;

  const threads = orders.map((order): ChatThread => {
    const role: ChatRole =
      order.buyerId === userId ? "buyer" : order.courier?.userId === userId ? "courier" : "company";
    const last = order.deliveryMessages[0];
    const buyerName = order.buyer.name?.trim() || "Client";
    const name =
      role === "buyer"
        ? courierName(order) || "Votre livreur"
        : role === "courier"
          ? buyerName
          : `${buyerName} ↔ ${courierName(order) || "livreur"}`;
    return {
      orderId: order.id,
      role,
      title: order.product.title,
      image: mediaCoverUrl(order.product.images),
      name,
      last: last
        ? {
            body: last.body,
            from: last.fromRole === "COURIER" ? "courier" : "buyer",
            createdAt: last.createdAt,
          }
        : null,
      unread:
        role === "buyer"
          ? unreadOf(order.id, "COURIER")
          : role === "courier"
            ? unreadOf(order.id, "BUYER")
            : 0,
      open: chatOpen(order),
    };
  });
  return threads.sort(
    (a, b) => (b.last?.createdAt.getTime() ?? 0) - (a.last?.createdAt.getTime() ?? 0),
  );
}
