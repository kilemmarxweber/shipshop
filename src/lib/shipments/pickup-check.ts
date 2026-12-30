/**
 * Remise d'un colis entre villes au point de retrait.
 *
 * Le partenaire vérifie le code du client (QR scanné ou code saisi) avant de lui
 * donner le colis ; le client confirme ensuite la réception, et la boutique est
 * payée. Tant qu'il n'a pas confirmé, il peut signaler un problème : la
 * vérification est annulée, rien n'est versé et le colis reste au point de
 * retrait. La référence écrite sur le colis (SS-…) ne vaut pas preuve : tout le
 * monde peut la lire.
 */
import { cancelAccepted } from "@/lib/cancel-request/guard";
import { cartCode } from "@/lib/cart-handover";
import { parseHandoverQrPayload } from "@/lib/handover";
import { scheduleNotice } from "@/lib/notify/order-notices";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { maybeCompleteShopHandover } from "@/lib/shop-handover";
import type { Tx } from "@/lib/shipments/money";
import { notifyShipment } from "@/lib/shipments/notices";
import { ISSUE_TYPES, ISSUE_WISHES, sameCode, type IssueType, type IssueWish } from "@/lib/shipments/rules";
import { act, openOrders, ShipmentError, type Full, type Who } from "@/lib/shipments/service";
import { platformUserIds, tell } from "@/lib/supervision/notify";
import { OPEN_COMPLAINTS } from "@/lib/supervision/rules";

const WRONG_CODE = "Ce code n’est pas celui de ce colis. Ne remettez pas le colis.";

type Proof = { code: string | null; qrPayload: string | null };

/** Le reçu de chaque boutique dont le colis est dans cet envoi. */
const handovers = (shipment: Full) => [shipment.handover, ...shipment.members.map((member) => member.handover)];

/**
 * Tout ce que le client peut montrer pour CE colis : le code de sa boutique, le
 * QR d'un de ses articles, ou le QR unique de son panier.
 */
function proves(shipment: Full, { code, qrPayload }: Proof) {
  const raw = (qrPayload ?? code ?? "").trim();
  if (!raw) return false;
  const carts = handovers(shipment).flatMap((handover) => handover.checkoutId ?? []);
  const qr = parseHandoverQrPayload(raw);
  if (qr?.v === 3) return carts.includes(qr.k!) && qr.c === cartCode(qr.k!);
  const items = openOrders(shipment);
  const receipts = items.flatMap((order) => order.pickupReceipt?.code ?? []);
  const shops = handovers(shipment).map((handover) => handover.code);
  // Un QR d'une autre commande porte un autre code : il est refusé comme une faute de saisie.
  const typed = qr ? qr.c : raw;
  return [...shops, ...receipts, ...carts.map(cartCode)].some((stored) => sameCode(typed, stored));
}

/** Articles dont la remise n'a pas encore été vérifiée. */
const unchecked = (shipment: Full) =>
  openOrders(shipment).filter(
    (order) => order.pickupReceipt && !order.pickupReceipt.scannedAt && !order.pickupReceipt.redeemedAt,
  );

/** Le code présenté est le bon : un seul scan vaut pour tous les articles du colis. */
export async function checkPickupCode(who: Who, input: Proof) {
  // Freine la recherche de codes au hasard.
  const limit = await takeDistributedRateLimit(`shipment-code:${who.userId}`, 30, 10 * 60_000);
  if (!limit.allowed) throw new ShipmentError(429, "Trop d’essais, réessayez dans quelques minutes");
  let checked = false;
  const result = await act(
    {
      ...who,
      action: "check_code",
      replay: (shipment) => proves(shipment, input) && unchecked(shipment).length === 0,
    },
    async ({ tx, shipment, userId, log }) => {
      if (!proves(shipment, input)) throw new ShipmentError(409, WRONG_CODE);
      const now = new Date();
      const items = unchecked(shipment);
      for (const order of items) {
        // Annulation acceptée : cet article n'est plus remis, les autres si.
        if (await cancelAccepted(tx, order.id)) continue;
        const claimed = await tx.pickupReceipt.updateMany({
          where: { id: order.pickupReceipt!.id, scannedAt: null, redeemedAt: null },
          data: { scannedAt: now },
        });
        if (!claimed.count) continue;
        await tx.order.update({ where: { id: order.id }, data: { status: "AWAITING_CONFIRM" } });
        await tx.deliveryEvent.create({
          data: {
            orderId: order.id,
            status: "AWAITING_CONFIRM",
            note: "Code vérifié au point de retrait, en attente de confirmation du client",
            actorUserId: userId,
          },
        });
      }
      for (const handoverId of new Set(items.map((order) => order.handoverId))) {
        await maybeCompleteShopHandover(tx, handoverId);
      }
      await log("CODE_CHECKED");
      checked = true;
    },
  );
  if (checked) {
    const event = result.events.at(-1)!.id;
    scheduleNotice("pickup code checked", () => notifyShipment(who.id, "CODE_CHECKED", event));
  }
  return result;
}

/** La vérification faite ne vaut plus : le colis reste au point de retrait, rien n'est versé. */
async function suspendHandover(tx: Tx, shipment: Full, userId: string) {
  const items = openOrders(shipment).filter(
    (order) => order.pickupReceipt?.scannedAt && !order.pickupReceipt.redeemedAt,
  );
  for (const order of items) {
    await tx.pickupReceipt.update({ where: { id: order.pickupReceipt!.id }, data: { scannedAt: null } });
    await tx.order.update({ where: { id: order.id }, data: { status: "OUT_FOR_DELIVERY" } });
    await tx.deliveryEvent.create({
      data: {
        orderId: order.id,
        status: "OUT_FOR_DELIVERY",
        note: "Remise suspendue : le client signale un problème",
        actorUserId: userId,
      },
    });
  }
  await tx.shopHandover.updateMany({
    where: { id: { in: items.flatMap((order) => order.handoverId ?? []) } },
    data: { completedAt: null },
  });
}

/**
 * Problème au retrait, avant confirmation : une plainte est ouverte pour
 * l'équipe, la boutique et le partenaire sont prévenus. La boutique échange ou
 * annule l'article (le transport, déjà effectué, n'est pas rendu) ; un colis
 * perdu ou abîmé chez le partenaire est déclaré par sa société.
 */
export async function reportIssue(who: Who, input: { type: IssueType; wish: IssueWish; note: string }) {
  const note = `${ISSUE_TYPES[input.type]} · ${ISSUE_WISHES[input.wish]} demandé : ${input.note}`;
  const reason = input.type === "NOT_AS_ORDERED" ? "NOT_AS_ORDERED" : "LOST_OR_DAMAGED";
  const result = await act({ ...who, action: "report_issue" }, async ({ tx, shipment, userId, log }) => {
    const [order] = openOrders(shipment);
    if (!order) throw new ShipmentError(409, "Aucun article à signaler dans ce colis");
    await suspendHandover(tx, shipment, userId);
    const description = `Au retrait à ${shipment.toCity.name}. ${note}`;
    const open = await tx.deliveryComplaint.findFirst({
      where: { orderId: order.id, reason, status: { in: OPEN_COMPLAINTS } },
      select: { id: true },
    });
    if (open) {
      await tx.deliveryComplaint.update({ where: { id: open.id }, data: { description } });
    } else {
      await tx.deliveryComplaint.create({
        data: { orderId: order.id, buyerId: userId, companyId: shipment.partner?.companyId ?? null, reason, description },
      });
    }
    await log("PROBLEM", { note });
  });
  const event = result.events.at(-1)!.id;
  scheduleNotice("pickup issue", async () => {
    await notifyShipment(who.id, "ISSUE_SHOP", event, { note });
    await notifyShipment(who.id, "ISSUE_PARTNER", event, { note });
    await tell(
      await platformUserIds(),
      `pickup-issue:${event}`,
      "Problème signalé au retrait",
      `${result.shop.name} → ${result.to} : ${note}`,
      "/shops/admin/supervision",
    );
  });
  return result;
}
