/**
 * Article déjà livré et vérifié : il ne se rend pas librement. Le client signale
 * un souci, la boutique propose de le rapporter ou non. Celui qui ne veut pas se
 * déplacer fait venir un livreur (le même que pour la livraison s'il est libre),
 * et la solution trouvée, la boutique peut faire livrer l'article à nouveau.
 * Chaque trajet est une course payée par le client avant le départ :
 *
 *   ISSUE_BACK   du client à la boutique (retour accepté par la boutique)
 *   ISSUE_AGAIN  de la boutique au client (proposé par la boutique)
 *
 * Une course est une mission (`DeliveryMission`), sans nouvelle table : `stops`
 * porte le départ, l'arrivée et l'heure de chaque passage. L'argent est gardé
 * jusqu'à l'arrivée, et rendu en entier si la course est annulée avant que le
 * livreur ait l'article.
 */
import { createHmac } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { debitBuyerWallet } from "@/lib/checkout";
import { proposeCouriers } from "@/lib/courier-match";
import { DeliveryError } from "@/lib/delivery/error";
import {
  MISSION_STATUS_LABEL,
  missionReference,
  setMissionCourier,
  type MissionStatus,
  type MissionStop,
} from "@/lib/delivery/mission";
import { listAddresses } from "@/lib/geo/addresses";
import { issueFiles, issueRunMeta, type IssueFile } from "@/lib/issue-return";
import { deliveryCents, formatMoney, parseCurrency, shopFxRates } from "@/lib/money";
import { notifyIssueRun, notifyRunOffered, scheduleNotice } from "@/lib/notify/order-notices";
import { reachablePhone } from "@/lib/phone";
import { courierNetCents, loadFeeRates } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";
import { companyRates, quoteShipping, requote, ShippingUnavailableError, type ShippingQuote } from "@/lib/shipping";
import { refundRun, releaseRun, type Tx } from "@/lib/shipments/money";

export const RUN_KINDS = ["ISSUE_BACK", "ISSUE_AGAIN"] as const;
export type RunKind = (typeof RUN_KINDS)[number];
export const isIssueRun = (kind: string): kind is RunKind => (RUN_KINDS as readonly string[]).includes(kind);

export const OPEN_ISSUE = ["OPEN", "SELLER_REPLIED"] as const;

/** `shopId` vide : chez le client. */
export type RunStop = MissionStop & {
  address: string | null;
  commune?: string | null;
  orderId: string;
  issueId: string;
  product: string;
  /** Article pris (départ) ou remis (arrivée). */
  doneAt?: string;
};

/** Trajets possibles pour un même signalement. */
const MAX_RUNS = 20;
const runId = (issueId: string, turn: number) => `run_${issueId}_${turn}`;
const runIds = (issueId: string) => Array.from({ length: MAX_RUNS }, (_, i) => runId(issueId, i + 1));

type Db = Tx | typeof prisma;

const runSelect = {
  id: true,
  kind: true,
  buyerId: true,
  courierId: true,
  stops: true,
  feeCents: true,
  currency: true,
  acceptedAt: true,
  releasedAt: true,
  refundedAt: true,
  createdAt: true,
  courier: { select: { id: true, name: true, firstName: true, phone: true, userId: true, companyId: true } },
} satisfies Prisma.DeliveryMissionSelect;

type Run = Prisma.DeliveryMissionGetPayload<{ select: typeof runSelect }>;

export const runStops = (run: { stops: unknown }) => run.stops as [RunStop, RunStop];
const isOpen = (run: { releasedAt: Date | null; refundedAt: Date | null }) => !run.releasedAt && !run.refundedAt;
export const inHand = (run: { stops: unknown }) => Boolean(runStops(run)[0].doneAt);

export function runStatus(run: Pick<Run, "releasedAt" | "refundedAt" | "stops" | "courierId" | "acceptedAt">): MissionStatus {
  if (run.refundedAt) return "CANCELLED";
  if (run.releasedAt) return "COMPLETED";
  if (inHand(run)) return "IN_TRANSIT";
  if (!run.courierId) return "WAITING";
  return run.acceptedAt ? "ACCEPTED" : "ASSIGNED";
}

/** Du plus ancien au plus récent. */
function runsOf(db: Db, issueId: string): Promise<Run[]> {
  return db.deliveryMission.findMany({
    where: { id: { in: runIds(issueId) } },
    orderBy: { createdAt: "asc" },
    select: runSelect,
  });
}

// ─── Codes ───────────────────────────────────────────────────────

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * Code que montre celui qui remet l'article (départ), puis celui qui le reçoit
 * (arrivée). Dérivé avec le secret du serveur : rien à stocker.
 */
export function runCode(missionId: string, step: "pickup" | "drop") {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.ENCRYPTION_SECRET;
  if (!secret) throw new Error("Secret serveur manquant");
  const digest = createHmac("sha256", secret).update(`run:${missionId}:${step}`).digest();
  return Array.from({ length: 6 }, (_, i) => ALPHABET[digest[i]! % ALPHABET.length]).join("");
}

// ─── Prix et livreur ─────────────────────────────────────────────

const orderSelect = {
  id: true,
  buyerId: true,
  shopId: true,
  status: true,
  courierId: true,
  deliveryCityId: true,
  deliveryCommune: true,
  deliveryLat: true,
  deliveryLng: true,
  deliveryAddress: true,
  product: { select: { title: true, currency: true } },
  shop: {
    select: { id: true, name: true, lat: true, lng: true, address: true, fxCdfPerUsd: true, fxKwPerUsd: true },
  },
} satisfies Prisma.OrderSelect;

type RunOrder = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

type Place = { cityId: string | null; commune: string | null; lat: number | null; lng: number | null; text: string };

const placeText = (parts: (string | null | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");

/** Où est le client : l'adresse choisie, sinon celle de la livraison, sinon son adresse enregistrée. */
async function clientPlaces(order: RunOrder) {
  const places: (Place & { id: string })[] = [];
  if (order.deliveryAddress) {
    places.push({
      id: "order",
      cityId: order.deliveryCityId,
      commune: order.deliveryCommune,
      lat: order.deliveryLat,
      lng: order.deliveryLng,
      text: order.deliveryAddress,
    });
  }
  for (const row of await listAddresses(order.buyerId)) {
    places.push({
      id: row.id,
      cityId: row.cityId,
      commune: row.commune,
      lat: row.lat,
      lng: row.lng,
      text: placeText([row.avenue, row.parcelle, row.quartier, row.commune, row.city.name]),
    });
  }
  return places;
}

const request = (order: RunOrder, quote: ShippingQuote, excludeIds: string[]) => ({
  destLat: quote.destLat,
  destLng: quote.destLng,
  commune: quote.commune,
  remoteZone: quote.kind === "REMOTE",
  shopId: order.shopId,
  zoneId: quote.zoneId,
  excludeIds,
  // Les codes se saisissent dans l'espace livreur.
  withAccount: true,
});

/** Le livreur de la commande s'il est libre, sinon un autre ; avec le tarif de sa société. */
async function pickCourier(order: RunOrder, quote: ShippingQuote, excludeIds: string[] = []) {
  const [all, rates] = await Promise.all([
    proposeCouriers({ ...request(order, quote, excludeIds), limit: 500 }),
    companyRates(quote.cityId),
  ]);
  const priced = (row: (typeof all)[number]) => {
    const rate = rates.find((one) => one.companyId === row.courier.companyId);
    return { courier: row.courier, eta: row.eta, quote: rate ? requote(quote, rate) : quote };
  };
  const same = all.find((row) => row.courier.id === order.courierId);
  if (same) return { ...priced(same), same: true };
  const fits = (row: (typeof all)[number]) =>
    quote.provider === "SHOP"
      ? row.courier.shopId === order.shopId
      : quote.deliveryCompanyId
        ? row.courier.companyId === quote.deliveryCompanyId
        : true;
  const next = all.find(fits) ?? all[0];
  return next ? { ...priced(next), same: false } : null;
}

const FAR = new Set(["INTERCITY", "INTERNATIONAL"]);

async function planRun(order: RunOrder, addressId?: string | null) {
  const places = await clientPlaces(order);
  const place = addressId ? places.find((row) => row.id === addressId) : places[0];
  if (!place) {
    throw new DeliveryError(
      addressId ? "Adresse introuvable" : "Aucune adresse enregistrée : ajoutez-la dans le panier, au moment de choisir la livraison.",
      409,
      "NO_ADDRESS",
    );
  }
  let quote: ShippingQuote;
  try {
    quote = await quoteShipping({
      shopId: order.shopId,
      cityId: place.cityId,
      commune: place.commune,
      lat: place.lat,
      lng: place.lng,
    });
  } catch (error) {
    if (!(error instanceof ShippingUnavailableError)) throw error;
    throw new DeliveryError(
      FAR.has(error.code)
        ? "La boutique est dans une autre ville : aucun livreur ne fait ce trajet. Convenez-en avec elle par message."
        : "Aucun livreur ne dessert cette adresse pour le moment.",
      409,
      "NO_ROUTE",
    );
  }
  const found = await pickCourier(order, quote);
  if (!found) throw new DeliveryError("Aucun livreur n'est libre pour le moment. Réessayez un peu plus tard.", 409, "NO_COURIER");
  const currency = parseCurrency(order.product.currency);
  return {
    places,
    place,
    ...found,
    currency,
    cents: deliveryCents(found.quote.shippingCents, currency, order.shop),
  };
}

/** Course que le client peut payer maintenant, selon l'état du dossier. */
export const payableRun = (file: IssueFile): RunKind | null =>
  file.returnState === "AUTHORIZED" ? "ISSUE_BACK" : file.redeliver ? "ISSUE_AGAIN" : null;

// ─── Lecture ─────────────────────────────────────────────────────

export async function loadIssue(orderId: string, issueId: string) {
  const issue = await withDbRetry(() =>
    prisma.orderIssue.findUnique({ where: { id: issueId }, include: { order: { select: orderSelect } } }),
  );
  if (!issue || issue.orderId !== orderId) throw new DeliveryError("Signalement introuvable", 404);
  return issue;
}

type Issue = Awaited<ReturnType<typeof loadIssue>>;
type Viewer = "BUYER" | "SHOP";

const firstName = (courier: NonNullable<Run["courier"]>) =>
  courier.firstName?.trim() || courier.name.trim().split(/\s+/)[0] || "Le livreur";

/** Chacun ne voit que le code qu'il doit montrer, et le client seul voit le prix. */
function runView(run: Run, viewer: Viewer) {
  const status = runStatus(run);
  const open = isOpen(run);
  const picked = inHand(run);
  const shows =
    !open || !run.courierId
      ? null
      : run.kind === "ISSUE_BACK"
        ? viewer === "BUYER" && !picked
          ? "pickup"
          : null
        : viewer === "SHOP"
          ? picked
            ? null
            : "pickup"
          : picked
            ? "drop"
            : null;
  return {
    id: run.id,
    kind: run.kind as RunKind,
    status,
    statusLabel: MISSION_STATUS_LABEL[status],
    courier: run.courier && open ? { name: firstName(run.courier), phone: reachablePhone(run.courier.phone) } : null,
    code: shows && runCode(run.id, shows),
    ...(viewer === "BUYER" ? { feeCents: run.feeCents, currency: run.currency, canCancel: open && !picked } : {}),
  };
}

export async function issueRunState(issue: Issue, viewer: Viewer, addressId?: string | null) {
  const [files, runs] = await Promise.all([issueFiles([issue]), withDbRetry(() => runsOf(prisma, issue.id))]);
  const file = files.get(issue.id)!;
  const last = runs.at(-1) ?? null;
  const open = (OPEN_ISSUE as readonly string[]).includes(issue.status);
  const current = last && isOpen(last) ? last : null;
  const kind = open && !current ? payableRun(file) : null;
  let offer = null;
  let unavailable: string | null = null;
  if (viewer === "BUYER" && kind) {
    try {
      const plan = await planRun(issue.order, addressId);
      offer = {
        kind,
        cents: plan.cents,
        currency: plan.currency,
        courier: plan.courier.name.trim().split(/\s+/)[0]!,
        sameCourier: plan.same,
        addressId: plan.place.id,
        addresses: plan.places.map(({ id, text }) => ({ id, text })),
      };
    } catch (error) {
      if (!(error instanceof DeliveryError)) throw error;
      unavailable = error.message;
    }
  }
  return {
    returnState: file.returnState,
    /** La boutique propose de livrer l'article : au client de payer la course. */
    redeliver: file.redeliver,
    run: last && !last.refundedAt ? runView(last, viewer) : null,
    offer,
    unavailable,
    canOffer:
      viewer === "SHOP" && open && !current && !file.redeliver && file.returnState === "RECEIVED",
  };
}

// ─── Actions ─────────────────────────────────────────────────────

const stepNote = (tx: Tx, order: { id: string; status: RunOrder["status"] }, note: string, actorUserId: string | null, meta: Prisma.InputJsonObject) =>
  tx.deliveryEvent.create({ data: { orderId: order.id, status: order.status, note, actorUserId, meta } });

/** Une réponse à la fois par signalement : la suivante attend, puis relit l'état. */
async function lockIssue(tx: Tx, issueId: string) {
  const taken = await tx.orderIssue.updateMany({
    where: { id: issueId, status: { in: [...OPEN_ISSUE] } },
    data: { updatedAt: new Date() },
  });
  if (taken.count !== 1) throw new DeliveryError("Ce signalement est clos", 409);
}

/** Le client paie la course : elle part aussitôt chez un livreur. */
export async function payRun(
  issue: Issue,
  input: { userId: string; addressId?: string | null; expectedCents: number; currency: string },
) {
  if (issue.buyerId !== input.userId) throw new DeliveryError("Signalement introuvable", 404);
  const { order } = issue;
  const plan = await planRun(order, input.addressId);
  if (plan.cents !== input.expectedCents || plan.currency !== input.currency) {
    throw new DeliveryError("Le prix de la course a changé : vérifiez-le avant de payer.", 409, "PRICE_CHANGED");
  }
  const { courier } = plan;
  const created = await prisma.$transaction(async (tx) => {
    await lockIssue(tx, issue.id);
    const runs = await runsOf(tx, issue.id);
    // Double appui : la course est déjà payée, rien de plus n'est débité.
    if (runs.some(isOpen)) return null;
    const kind = payableRun((await issueFiles([issue], tx)).get(issue.id)!);
    if (!kind) throw new DeliveryError("Aucune course à payer pour ce signalement", 409);
    if (runs.length >= MAX_RUNS) throw new DeliveryError("Trop de trajets pour ce signalement : contactez Kwetu Shop", 409);
    const id = runId(issue.id, runs.length + 1);
    if (plan.cents > 0) {
      await debitBuyerWallet(tx, {
        buyerId: input.userId,
        currency: plan.currency,
        shopFx: shopFxRates(order.shop),
        totalCents: plan.cents,
        fxRef: `FX-RUN-${id}`,
        paymentRef: `RUN-PAY-${id}`,
        metadata: { transport: "RUN_PAID", missionId: id, orderId: order.id, shopId: order.shopId },
      });
    }
    const about = { orderId: order.id, issueId: issue.id, product: order.product.title };
    const client: RunStop = {
      ...about,
      shopId: "",
      name: "Client",
      lat: plan.quote.destLat,
      lng: plan.quote.destLng,
      address: plan.place.text,
      commune: plan.place.commune,
    };
    const shop: RunStop = {
      ...about,
      shopId: order.shopId,
      name: order.shop.name,
      lat: order.shop.lat,
      lng: order.shop.lng,
      address: order.shop.address,
    };
    await tx.deliveryMission.create({
      data: {
        id,
        kind,
        buyerId: input.userId,
        courierId: courier.id,
        cityId: plan.quote.cityId,
        stops: kind === "ISSUE_BACK" ? [client, shop] : [shop, client],
        feeCents: plan.cents,
        currency: plan.currency,
        distanceKm: plan.quote.distanceKm,
        etaMinutes: plan.eta.etaMinutes,
        assignments: { create: { courierId: courier.id, courierName: courier.name } },
      },
    });
    await stepNote(
      tx,
      order,
      kind === "ISSUE_BACK"
        ? `Course payée par le client : ${courier.name} rapporte l'article à ${order.shop.name}`
        : `Course payée par le client : ${courier.name} lui livre l'article à nouveau`,
      input.userId,
      issueRunMeta(issue.id, "paid"),
    );
    return id;
  });
  if (created) scheduleNotice("issue run", () => notifyIssueRun(created, "PAID"));
}

/** La boutique propose de livrer l'article à nouveau ; le client reçoit le prix. */
export async function offerRun(issue: Issue, actorUserId: string) {
  // Trajet impossible : la boutique le sait tout de suite. Personne de libre : ce sera plus tard.
  const plan = await planRun(issue.order).catch((error) => {
    if (error instanceof DeliveryError && error.code === "NO_COURIER") return null;
    if (error instanceof DeliveryError && error.code === "NO_ADDRESS") {
      throw new DeliveryError("Ce client n'a pas d'adresse enregistrée : convenez de la remise par message.", 409, "NO_ADDRESS");
    }
    throw error;
  });
  const turn = await prisma.$transaction(async (tx) => {
    await lockIssue(tx, issue.id);
    const file = (await issueFiles([issue], tx)).get(issue.id)!;
    if (file.returnState !== "RECEIVED") {
      throw new DeliveryError("Confirmez d'abord que vous avez reçu l'article", 409);
    }
    if (file.redeliver) throw new DeliveryError("Déjà proposé : le client doit payer la course", 409);
    const runs = await runsOf(tx, issue.id);
    if (runs.some(isOpen)) throw new DeliveryError("Une course est déjà en cours", 409);
    await tx.orderIssue.update({ where: { id: issue.id }, data: { status: "SELLER_REPLIED" } });
    await tx.message.updateMany({ where: { orderIssueId: issue.id, requiresAck: true }, data: { requiresAck: false, readAt: new Date() } });
    if (issue.conversationId) {
      await tx.message.create({
        data: {
          conversationId: issue.conversationId,
          senderId: actorUserId,
          kind: "ISSUE_RESOLUTION",
          orderIssueId: issue.id,
          body: "🛵 Votre article est prêt. Ouvrez votre commande pour faire venir un livreur, à vos frais, ou passez le prendre à la boutique.",
        },
      });
      await tx.conversation.update({ where: { id: issue.conversationId }, data: { updatedAt: new Date() } });
    }
    await stepNote(tx, issue.order, "La boutique propose de livrer l'article à nouveau, aux frais du client", actorUserId, issueRunMeta(issue.id, "asked"));
    return runs.length;
  });
  scheduleNotice("issue run offered", () =>
    notifyRunOffered(issue.orderId, `${issue.id}:${turn}`, plan && formatMoney(plan.cents, plan.currency)),
  );
}

/** Rend la course en entier. `force` : l'équipe Kwetu Shop, article perdu ou livreur injoignable. */
async function cancelInTx(tx: Tx, run: Run, actorUserId: string | null, force = false) {
  await tx.deliveryMission.updateMany({ where: { id: run.id }, data: { updatedAt: new Date() } });
  const fresh = await tx.deliveryMission.findUniqueOrThrow({ where: { id: run.id }, select: runSelect });
  if (!isOpen(fresh)) return false;
  if (inHand(fresh) && !force) {
    throw new DeliveryError("Le livreur a déjà l'article : attendez qu'il soit remis", 409, "RUN_IN_HAND");
  }
  await refundRun(tx, run.id, actorUserId, "RUN");
  const [from] = runStops(fresh);
  const order = await tx.order.findUniqueOrThrow({ where: { id: from.orderId }, select: { id: true, status: true } });
  await stepNote(tx, order, "Course annulée : son prix est rendu au client", actorUserId, issueRunMeta(from.issueId, "cancelled"));
  return true;
}

export async function cancelRun(issue: Issue, userId: string) {
  if (issue.buyerId !== userId) throw new DeliveryError("Signalement introuvable", 404);
  const run = (await withDbRetry(() => runsOf(prisma, issue.id))).find(isOpen);
  if (!run) throw new DeliveryError("Aucune course en cours", 409);
  if (await prisma.$transaction((tx) => cancelInTx(tx, run, userId))) {
    scheduleNotice("issue run cancelled", () => notifyIssueRun(run.id, "CANCELLED"));
  }
}

/** Annulation par l'équipe Kwetu Shop, même si le livreur a déjà l'article. */
export async function cancelRunByTeam(missionId: string, actorUserId: string) {
  const run = await withDbRetry(() => prisma.deliveryMission.findUnique({ where: { id: missionId }, select: runSelect }));
  if (!run || !isIssueRun(run.kind)) throw new DeliveryError("Mission introuvable", 404);
  const done = await prisma.$transaction((tx) => cancelInTx(tx, run, actorUserId, true));
  if (!done) throw new DeliveryError("Cette course est déjà terminée", 409);
  scheduleNotice("issue run cancelled", () => notifyIssueRun(missionId, "CANCELLED"));
}

/**
 * Le signalement se ferme : la course pas commencée est rendue ; un article en
 * route doit d'abord arriver.
 */
export async function closeRuns(tx: Tx, issueId: string, actorUserId: string) {
  const run = (await runsOf(tx, issueId)).find(isOpen);
  if (!run || !(await cancelInTx(tx, run, actorUserId))) return;
  // Envoyée après la réponse ; relit la course, et se tait si rien n'a été rendu.
  scheduleNotice("issue run cancelled", () => notifyIssueRun(run.id, "CANCELLED"));
}

export const hasOpenRun = async (tx: Tx, issueId: string) => (await runsOf(tx, issueId)).some(isOpen);

/**
 * « J'ai reçu l'article » : la boutique l'a en main, la course est versée. Sans
 * course, le client est venu lui-même.
 */
export async function receiveBackRun(tx: Tx, issueId: string) {
  const run = (await runsOf(tx, issueId)).find(isOpen);
  if (!run) return;
  await tx.deliveryMission.updateMany({ where: { id: run.id }, data: { updatedAt: new Date() } });
  const fresh = await tx.deliveryMission.findUniqueOrThrow({ where: { id: run.id }, select: runSelect });
  if (!isOpen(fresh)) return;
  if (!inHand(fresh)) {
    throw new DeliveryError(
      "Un livreur doit encore prendre l'article chez le client et saisir son code. Si le client est venu lui-même, demandez-lui d'annuler la course.",
      409,
      "RUN_NOT_STARTED",
    );
  }
  await finish(tx, fresh);
}

/** L'article est arrivé : heure notée, course versée. */
async function finish(tx: Tx, run: Run) {
  const [from, to] = runStops(run);
  await tx.deliveryMission.update({
    where: { id: run.id },
    data: { stops: [from, { ...to, doneAt: new Date().toISOString() }] },
  });
  if (!(await releaseRun(tx, run, "RUN"))) throw new DeliveryError("La course n'a pas pu être versée, réessayez", 409);
}

// ─── Livreur ─────────────────────────────────────────────────────

/** Courses du livreur après un signalement, pas encore finies. */
export async function courierRuns(courier: { id: string; companyId: string | null }) {
  const [rows, rates] = await Promise.all([
    withDbRetry(() =>
      prisma.deliveryMission.findMany({
        where: { courierId: courier.id, kind: { in: [...RUN_KINDS] }, releasedAt: null, refundedAt: null },
        orderBy: { createdAt: "asc" },
        take: 20,
        select: { ...runSelect, buyer: { select: { name: true, phone: true } } },
      }),
    ),
    loadFeeRates(),
  ]);
  const shopIds = rows.flatMap((row) => runStops(row).map((stop) => stop.shopId)).filter(Boolean);
  const shops = shopIds.length
    ? await withDbRetry(() =>
        prisma.shop.findMany({
          where: { id: { in: shopIds } },
          select: { id: true, contactPhone: true, owner: { select: { phone: true } } },
        }),
      )
    : [];
  return rows.map((row) => {
    const picked = inHand(row);
    const status = runStatus(row);
    const currency = parseCurrency(row.currency);
    const view = (stop: RunStop) => {
      const shop = shops.find((one) => one.id === stop.shopId);
      return {
        client: !stop.shopId,
        name: stop.shopId ? stop.name : (row.buyer.name?.trim().split(/\s+/)[0] ?? "Client"),
        address: stop.address,
        lat: stop.lat,
        lng: stop.lng,
        phone: reachablePhone(stop.shopId ? (shop?.contactPhone ?? shop?.owner?.phone) : row.buyer.phone),
      };
    };
    const [from, to] = runStops(row);
    return {
      id: row.id,
      reference: missionReference(row.id),
      kind: row.kind as RunKind,
      product: from.product,
      statusLabel: MISSION_STATUS_LABEL[status],
      picked,
      from: view(from),
      to: view(to),
      /** 0 : la somme est versée à sa société. */
      gainCents: courier.companyId ? 0 : courierNetCents(row.feeCents, currency, shopFxRates(), rates(row.createdAt).shippingFeeBps),
      currency,
      /** À l'arrivée en boutique, c'est elle qui confirme : pas de code. */
      needsCode: !picked || row.kind === "ISSUE_AGAIN",
      canAccept: !row.acceptedAt && !picked,
      canRefuse: !picked,
    };
  });
}

/** Le livreur saisit le code montré par celui qui remet, puis par celui qui reçoit. */
export async function enterRunCode(courier: { id: string; name: string }, userId: string, missionId: string, code: string) {
  const typed = code.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const step = await prisma.$transaction(async (tx) => {
    const locked = await tx.deliveryMission.updateMany({
      where: { id: missionId, courierId: courier.id, kind: { in: [...RUN_KINDS] }, releasedAt: null, refundedAt: null },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) throw new DeliveryError("Course introuvable ou déjà terminée", 404);
    const run = await tx.deliveryMission.findUniqueOrThrow({ where: { id: missionId }, select: runSelect });
    const [from, to] = runStops(run);
    const order = await tx.order.findUniqueOrThrow({ where: { id: from.orderId }, select: { id: true, status: true } });
    if (!from.doneAt) {
      if (typed !== runCode(run.id, "pickup")) throw new DeliveryError("Code incorrect : demandez celui de cette course", 400, "BAD_CODE");
      await tx.deliveryMission.update({
        where: { id: run.id },
        data: { stops: [{ ...from, doneAt: new Date().toISOString() }, to], acceptedAt: run.acceptedAt ?? new Date() },
      });
      await stepNote(
        tx,
        order,
        run.kind === "ISSUE_BACK"
          ? `${courier.name} a pris l'article chez le client, pour ${to.name}`
          : `${courier.name} a pris l'article à ${from.name}, pour le client`,
        userId,
        issueRunMeta(from.issueId, "picked"),
      );
      return "PICKED" as const;
    }
    if (typed === runCode(run.id, "pickup")) throw new DeliveryError("Vous avez déjà pris cet article", 409, "ALREADY_PICKED_UP");
    if (run.kind === "ISSUE_BACK") {
      throw new DeliveryError(`${to.name} confirme la réception dans sa messagerie : demandez-lui de le faire devant vous`, 409);
    }
    if (typed !== runCode(run.id, "drop")) throw new DeliveryError("Code incorrect : demandez celui du client", 400, "BAD_CODE");
    await finish(tx, run);
    await stepNote(tx, order, `Article livré à nouveau au client par ${courier.name}`, userId, issueRunMeta(from.issueId, "sent"));
    return "DELIVERED" as const;
  });
  scheduleNotice("issue run step", () => notifyIssueRun(missionId, step));
  return step;
}

/** Course sans livreur (refus, transfert, personne de libre) : le même prix, un autre livreur. */
export async function nextRunCourier(run: { stops: unknown; cityId: string | null }, excludeIds: string[]) {
  const stops = runStops(run);
  const [from] = stops;
  const client = stops.find((stop) => !stop.shopId)!;
  const order = await withDbRetry(() => prisma.order.findUnique({ where: { id: from.orderId }, select: orderSelect }));
  if (!order) return null;
  const quote = await quoteShipping({
    shopId: order.shopId,
    cityId: run.cityId,
    commune: client.commune,
    lat: client.lat,
    lng: client.lng,
  }).catch((error) => {
    if (error instanceof ShippingUnavailableError) return null;
    throw error;
  });
  return quote && ((await pickCourier(order, quote, excludeIds))?.courier ?? null);
}

/** Change le livreur d'une course dont l'article n'est pas encore pris. */
export async function moveRun(
  missionId: string,
  input: {
    from: string | null;
    to: { id: string; name: string } | null;
    reason: "REASSIGNED" | "REFUSED";
    actorUserId: string | null;
    note?: string;
  },
) {
  await prisma.$transaction(async (tx) => {
    const locked = await tx.deliveryMission.updateMany({
      where: { id: missionId, courierId: input.from, releasedAt: null, refundedAt: null },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) throw new DeliveryError("La course a changé, réessayez", 409);
    const run = await tx.deliveryMission.findUniqueOrThrow({ where: { id: missionId }, select: { stops: true } });
    if (inHand(run)) throw new DeliveryError("Le livreur a déjà l'article", 409);
    await setMissionCourier(tx, missionId, input.to, input.reason, input.actorUserId, input.note);
  });
  // Celui qui refuse le sait déjà.
  const removed = input.reason === "REASSIGNED" ? input.from : null;
  if (input.to) scheduleNotice("issue run courier", () => notifyIssueRun(missionId, "COURIER", removed));
}
