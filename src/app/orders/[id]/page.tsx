"use client";

import { mediaCoverUrl } from "@/lib/media";

import { variantLabel } from "@/lib/cart-variant";
import { OrderOptions } from "@/components/order-options";
import { OrderLots, type OrderLotLine } from "@/components/order-lots";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  MapPin,
  QrCode,
  Receipt,
  Truck,
  Weight,
} from "lucide-react";
import { toast } from "sonner";
import { SettlementLines } from "@/components/settlement-lines";
import { authClient } from "@/lib/auth-client";
import type { Settlement } from "@/lib/settlement";
import { fetchJson } from "@/lib/fetch-json";
import { ISSUE_PHOTOS_MAX, ISSUE_TYPE_LABELS, qrImageUrl } from "@/lib/handover";
import type { IssueReturn } from "@/lib/issue-return";
import type { LossView } from "@/lib/loss-view";
import { formatEstimate, type WeightEstimate } from "@/lib/product-measures";
import type { OrderShipment } from "@/lib/shipments/client";
import { SHIPPED } from "@/lib/shipments/rules";
import { formatMoney, cn } from "@/lib/utils";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import {
  ORDER_UPDATED_EVENT,
  ORDER_UPDATED_STORAGE_KEY,
} from "@/lib/order-events";
import { useLeaveGuard, usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { LossCard } from "@/components/loss-card";
import { PageLoader } from "@/components/page-loader";
import { PhotoInput, PhotoRow } from "@/components/photo-input";
import { IssueRun, type OpenRun } from "@/components/orders/issue-run";
import { handoverState, orderRefreshMs, othersToHandOver, qrStillNeeded } from "@/lib/order-live";
import { ISSUE_STATUS_LABELS } from "@/lib/delivery/event-note";
import { isTransitStepActive, orderStatusLabel, orderStepLabel } from "@/lib/order-status-label";
import { statusWord } from "@/lib/status-words";
import { ShopHoursNotice } from "@/components/shop-hours-notice";
import type { ShopHoursFields } from "@/lib/shop-hours";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DeliveryTrackingPanel } from "@/components/delivery-tracking-panel";
import { ShipmentCard } from "@/components/shipments/shipment-card";
import { ComplaintBlock } from "@/components/supervision/complaint-block";
import { CancelRequestCard } from "@/components/cancel-request-card";
import { OrderReceiptButton } from "@/components/order-receipt-button";
import { receiptAvailable } from "@/lib/receipt";


type OrderIssue = {
  id: string;
  type: string;
  description: string;
  status: string;
  conversationId: string | null;
  createdAt: string;
  photos?: string[];
  returnState?: IssueReturn;
};

type OrderDetail = {
  /** Commande d'un panier à plusieurs boutiques : lien vers son suivi complet. */
  checkoutId?: string | null;
  id: string;
  status: string;
  escrowReleasedAt?: string | null;
  productCents: number;
  shippingCents: number;
  /** Envoyé à la boutique seulement. */
  settlement?: Settlement | null;
  totalCents: number;
  amountCents: number;
  fulfillmentType: "DELIVERY" | "PICKUP";
  deliveryAddress: string | null;
  deliveryCommune: string | null;
  contactPhone: string | null;
  /** Indicatif : calculé d’après le poids déclaré des articles. */
  estimatedWeight?: WeightEstimate;
  distanceKm: number | null;
  courierDistanceKm: number | null;
  etaMinutes: number | null;
  etaAt: string | null;
  proximityNotifiedAt: string | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  optionColor?: string | null;
  optionSize?: string | null;
  /** Accompagnements, suppléments et instructions pour la boutique. */
  selectedOptions?: unknown;
  buyerNote?: string | null;
  /** Lots vendus (pharmacie) : numéro et péremption. */
  lots?: OrderLotLine[];
  product: { title: string; images: string[] };
  shop: {
    id: string;
    name: string;
    lat?: number;
    lng?: number;
  } & ShopHoursFields;
  courierPickedUpAt?: string | null;
  deliveryStage?: string | null;
  courierId?: string | null;
  courier: {
    id: string;
    name: string;
    phone: string;
    address?: string | null;
    lat?: number;
    lng?: number;
    lastLat?: number | null;
    lastLng?: number | null;
  } | null;
  pickupReceipt: {
    code: string;
    qrPayload: string;
    scannedAt: string | null;
    redeemedAt: string | null;
  } | null;
  handover?: {
    id: string;
    code: string;
    qrPayload: string;
    completedAt: string | null;
    orders: {
      id: string;
      status: string;
      optionColor?: string | null;
      optionSize?: string | null;
      product: { title: string; images: string[] };
      pickupReceipt: { scannedAt: string | null; redeemedAt: string | null } | null;
    }[];
  } | null;
  deliveryEvents: {
    id: string;
    status: string;
    note: string | null;
    createdAt: string;
  }[];
  issues?: OrderIssue[];
  supportRefund?: {
    status: string;
    refundCents: number;
    shippingRefundCents: number;
    sellerDueCents: number | null;
    currency: string;
    dueDeadline: string | null;
    refundedAt: string | null;
  } | null;
  /** Colis déclaré perdu ou abîmé par la société de livraison. */
  loss?: LossView | null;
  /** Colis pour une autre ville : remplace le livreur et le QR. */
  shipment?: OrderShipment | null;
  buyerId?: string;
  buyer?: { id: string; name?: string | null };
};

const REFUNDABLE = new Set([
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "FAILED",
]);

function OrderInner() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const [issueRun, setIssueRun] = useState<OpenRun>(null);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [issueType, setIssueType] = useState("WRONG_SIZE");
  const [issueDesc, setIssueDesc] = useState("");
  const [issuePhotos, setIssuePhotos] = useState<string[]>([]);
  const [showIssue, setShowIssue] = useState(false);

  usePageBack({ fallbackHref: "/orders" });
  useLeaveGuard({ busy });

  async function load() {
    const { res, data } = await fetchJson<{
      order?: OrderDetail;
      error?: string;
    }>(`/api/orders/${id}`);
    if (!res.ok || !data?.order) {
      toast.error(data?.error ?? "Commande introuvable");
      setOrder(null);
      return;
    }
    const issuesRes = await fetchJson<{ issues?: OrderIssue[] }>(
      `/api/orders/${id}/issues`,
    );
    setOrder({
      ...data.order,
      issues: issuesRes.data?.issues ?? [],
    });
  }

  useEffect(() => {
    if (session) load();
  }, [session, id]);

  useEffect(() => {
    if (!session) return;
    const refresh = () => {
      void load();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ORDER_UPDATED_STORAGE_KEY || !event.newValue) return;
      refresh();
    };
    window.addEventListener(ORDER_UPDATED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ORDER_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [session, id]);

  async function confirmReceipt() {
    setBusy(true);
    const { res, data } = await fetchJson<{
      error?: string;
      message?: string;
      status?: string;
    }>(`/api/orders/${id}/confirm-receipt`, { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Confirmation impossible");
      return;
    }
    toast.success(data?.message ?? "Livraison confirmée");
    await load();
  }

  const awaitingConfirm =
    order?.status === "AWAITING_CONFIRM" ||
    Boolean(order?.pickupReceipt?.scannedAt && !order.pickupReceipt.redeemedAt);

  const liveTracking =
    order?.fulfillmentType === "DELIVERY" &&
    order.courier &&
    order.status === "OUT_FOR_DELIVERY";

  // La position du livreur est rafraîchie par DeliveryTrackingPanel
  // (/tracking) ; la commande n'est rechargée qu'au changement d'étape
  // ou pendant l'attente de confirmation.
  const reloadOrder = useCallback(() => {
    void load().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // La boutique scanne sur son téléphone : la page relit seule, avant comme
  // après le scan, et dès que l'onglet redevient visible.
  const parcel = order?.handover?.orders.length ? order.handover.orders : order ? [order] : [];
  const refreshMs = orderRefreshMs(parcel);
  // Cet article est remis : son QR part, même si d'autres du panier attendent.
  const needsQr = order ? qrStillNeeded([order]) : false;
  const othersWaiting = order ? othersToHandOver(order.id, order.handover?.orders ?? []) : 0;

  useEffect(() => {
    if (!session || !refreshMs) return;
    const pull = () => {
      if (document.visibilityState === "visible") load().catch(() => undefined);
    };
    const t = setInterval(pull, refreshMs);
    document.addEventListener("visibilitychange", pull);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", pull);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, refreshMs, id]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!liveTracking) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [liveTracking]);

  const liveEtaText = useMemo(() => {
    if (!order?.etaAt) {
      if (order?.etaMinutes == null) return null;
      return order.etaMinutes < 60
        ? `${order.etaMinutes} min`
        : `${Math.floor(order.etaMinutes / 60)} h ${order.etaMinutes % 60} min`;
    }
    const ms = new Date(order.etaAt).getTime() - now;
    if (ms <= 0) return "imminent";
    const mins = Math.ceil(ms / 60000);
    return mins < 60
      ? `${mins} min`
      : `${Math.floor(mins / 60)} h ${mins % 60} min`;
  }, [order?.etaAt, order?.etaMinutes, now]);

  async function refund() {
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/orders/${id}/refund`,
      { method: "POST" },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Remboursement impossible");
      return;
    }
    toast.success("Remboursement crédité sur votre portefeuille");
    notifyWalletUpdated();
    await load();
  }

  async function submitIssue() {
    if (issueDesc.trim().length < 10) {
      toast.error("Décrivez le problème (10 caractères min.)");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{
      error?: string;
      conversationId?: string;
    }>(`/api/orders/${id}/issues`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: issueType, description: issueDesc, photos: issuePhotos }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Signalement impossible");
      return;
    }
    toast.success("Signalement urgent envoyé au vendeur");
    setShowIssue(false);
    setIssueDesc("");
    setIssuePhotos([]);
    if (data?.conversationId) {
      router.push(`/messages/${data.conversationId}`);
      return;
    }
    await load();
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }

  if (!order) {
    return (
      <PageLoader />
    );
  }

  const total = order.totalCents || order.amountCents;
  const estimatedWeight = formatEstimate(order.estimatedWeight);
  const handedOver = Boolean(order.pickupReceipt?.redeemedAt);
  const isBuyer =
    Boolean(session?.user?.id) &&
    (order.buyerId === session?.user?.id ||
      order.buyer?.id === session?.user?.id);
  const { shipment } = order;
  const canRefund =
    REFUNDABLE.has(order.status) &&
    // Colis perdu : remplacé ou remboursé sans que le client le demande.
    !order.loss &&
    !handedOver &&
    !awaitingConfirm &&
    // Colis en route : le serveur refuse l'annulation.
    order.status !== "OUT_FOR_DELIVERY" &&
    !(order.courierPickedUpAt && order.status !== "FAILED") &&
    // Colis parti avec le transporteur : plus d'annulation par le client.
    !(shipment && (!isBuyer || SHIPPED.has(shipment.status)));
  const canReport =
    (order.status === "DELIVERED" || order.status === "PICKED_UP") &&
    handedOver &&
    !order.supportRefund &&
    !(order.issues ?? []).some((i) =>
      ["OPEN", "SELLER_REPLIED"].includes(i.status),
    );
  const openIssue = (order.issues ?? []).find((i) =>
    ["OPEN", "SELLER_REPLIED", "CHANGE_CONFIRMED"].includes(i.status),
  );

  return (
    <div className="mx-auto w-full max-w-lg px-4 pb-10 pt-0">
      <div className="mb-4">
        <h1 className="font-heading text-lg font-bold">Suivi commande</h1>
        <p className="text-[11px] text-muted-foreground">
          {order.escrowReleasedAt ||
          order.status === "DELIVERED" ||
          order.status === "PICKED_UP"
            ? t("buy.sellerPaid")
            : awaitingConfirm
              ? orderStatusLabel(t, "AWAITING_CONFIRM")
              : orderStepLabel(t, order)}
        </p>
      </div>
      {order.supportRefund && (
        <SupportRefundCard
          refund={order.supportRefund}
          shippingCents={order.shippingCents}
          isBuyer={isBuyer}
        />
      )}
      <div className="mb-4 grid grid-cols-3 gap-1 text-center text-[10px] font-semibold">
        <div
          className={cn(
            "rounded-xl border px-1 py-2",
            "border-trust/40 bg-trust/10 text-trust",
          )}
        >
          {t("buy.held")}
        </div>
        <div
          className={cn(
            "rounded-xl border px-1 py-2",
            isTransitStepActive(order)
              ? "border-trust/40 bg-trust/10 text-trust"
              : "border-border text-muted-foreground",
          )}
        >
          {awaitingConfirm && !handedOver
            ? orderStatusLabel(t, "AWAITING_CONFIRM")
            : order.fulfillmentType === "PICKUP"
              ? t("buy.readyPickup")
              : t("buy.onTheWay")}
        </div>
        <div
          className={cn(
            "rounded-xl border px-1 py-2",
            order.escrowReleasedAt ||
              order.status === "DELIVERED" ||
              order.status === "PICKED_UP"
              ? "border-trust/40 bg-trust/10 text-trust"
              : "border-border text-muted-foreground",
          )}
        >
          {t("buy.sellerPaid")}
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4">
        <div className="flex gap-3">
          <div
            className="size-14 rounded-xl bg-cover bg-center"
            style={{ backgroundImage: `url(${mediaCoverUrl(order.product.images)})` }}
          />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{order.product.title}</p>
            {variantLabel(order) ? (
              <p className="text-xs font-semibold">{variantLabel(order)}</p>
            ) : null}
            <OrderOptions selectedOptions={order.selectedOptions} buyerNote={order.buyerNote} />
            <OrderLots lots={order.lots} />
            <p className="text-xs text-muted-foreground">@{order.shop.name}</p>
            <ShopHoursNotice hours={order.shop} className="mt-1" />
            <p className="mt-1 font-heading font-bold text-trust">
              {formatMoney(total)}
            </p>
          </div>
        </div>
        {!isBuyer && order.settlement ? (
          <div className="mt-3">
            <SettlementLines settlement={order.settlement} />
          </div>
        ) : null}
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          <p>
            Produit{" "}
            {formatMoney(
              order.productCents || order.amountCents - order.shippingCents,
            )}{" "}
            + transport{" "}
            {!shipment
              ? formatMoney(order.shippingCents)
              : shipment.paidCents > 0
                ? `${formatMoney(shipment.paidCents, shipment.currency ?? undefined)} (payé à part)`
                : shipment.freeRun
                  ? "offert (colis renvoyé)"
                  : "après la pesée"}
            {shipment && order.shippingCents > 0
              ? ` + livraison à domicile ${formatMoney(order.shippingCents, shipment.delivery.currency)}`
              : ""}
          </p>
          <p className="flex items-center gap-1">
            {order.fulfillmentType === "DELIVERY" ? (
              <Truck className="size-3" />
            ) : (
              <Receipt className="size-3" />
            )}
            {order.fulfillmentType === "DELIVERY"
              ? shipment
                ? `Envoi vers ${shipment.to}`
                : `Livraison · ${order.deliveryCommune}`
              : "Retrait boutique"}
          </p>
          {order.fulfillmentType === "DELIVERY" && estimatedWeight && !shipment?.quote ? (
            <p className="flex items-center gap-1">
              <Weight className="size-3" />
              Poids estimé du colis : {estimatedWeight}
            </p>
          ) : null}
          {order.deliveryAddress && (
            <p className="flex items-center gap-1">
              <MapPin className="size-3" />
              {order.deliveryAddress}
            </p>
          )}
          {order.courier && (
            <div className="space-y-0.5">
              <p>
                Livreur: {order.courier.name} · {order.courier.phone}
              </p>
              {order.courier.address && (
                <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <MapPin className="size-3 shrink-0" />
                  Base: {order.courier.address}
                </p>
              )}
            </div>
          )}
          {order.proximityNotifiedAt && (
            <p className="text-amber-400">
              Livreur signalé à proximité (&lt; 100 m)
            </p>
          )}
        </div>
      </div>

      {order.loss ? <LossCard loss={order.loss} side={isBuyer ? "BUYER" : "SHOP"} /> : null}

      {receiptAvailable(order) && (
        <OrderReceiptButton order={order} className="mt-4" />
      )}

      {isBuyer && order.checkoutId ? (
        <Link
          href={`/orders/checkout/${order.checkoutId}`}
          className="mb-4 block rounded-2xl border border-border bg-surface p-3 text-center text-xs font-semibold text-primary"
        >
          Suivi complet de la commande
        </Link>
      ) : null}
      {isBuyer && order.fulfillmentType === "DELIVERY" ? (
        <div className="mt-4">
          <ComplaintBlock orderId={order.id} />
        </div>
      ) : null}
      {!canRefund ? (
        <div className="mt-4">
          <CancelRequestCard key={order.status} orderId={order.id} />
        </div>
      ) : null}
      {shipment ? <ShipmentCard shipment={shipment} onChanged={reloadOrder} /> : null}

      {/* Colis d'une autre ville : carte du livreur une fois le partenaire en route vers le client. */}
      {order.fulfillmentType === "DELIVERY" &&
        order.status !== "PENDING" &&
        (!shipment || shipment.status === "DELIVERING") && (
        <div className="mt-4">
          <DeliveryTrackingPanel
            key={order.id}
            orderId={order.id}
            fallbackShopName={order.shop.name}
            onStageChange={reloadOrder}
          />
        </div>
      )}

      {/* Annulé, remboursé, perdu : plus rien à scanner, pas de carte vide. */}
      {order.pickupReceipt && !shipment && (needsQr || awaitingConfirm || handedOver) && (
        <div className="mt-4 rounded-2xl border border-primary/30 bg-gradient-to-b from-primary/15 to-[#13131a] p-5 text-center">
          <div className="mb-2 flex items-center justify-center gap-2 text-primary">
            <QrCode className="size-4" />
            <p className="text-xs font-bold tracking-wide uppercase">
              {needsQr ? "QR de cet article" : "Remise de cet article"}
            </p>
          </div>
          <p className={cn("mb-4 text-[11px] text-muted-foreground", !needsQr && "hidden")}>
            Présentez ce QR chez {order.shop.name}. Une fois scanné et confirmé,
            ce produit est payé. Les autres boutiques gardent leur propre QR.
          </p>
          {awaitingConfirm && !handedOver ? (
            <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-4 text-left">
              <p className="text-sm font-semibold text-amber-300">
                QR scanné par le vendeur
              </p>
              {isBuyer ? (
                <>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Confirmez que vous avez bien reçu le colis. Le statut boutique
                    passera alors à « terminé ».
                  </p>
                  <Button
                    className="mt-3 h-10 w-full cursor-pointer"
                    disabled={busy}
                    onClick={confirmReceipt}
                  >
                    {busy ? "…" : "Confirmer la réception"}
                  </Button>
                </>
              ) : (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  En attente de l’acheteur (
                  {order.buyer?.name ?? "compte qui a payé"}). Seul ce compte
                  peut confirmer la réception.
                </p>
              )}
            </div>
          ) : null}
          {!handedOver && !isBuyer ? (
            <p className="text-[11px] text-muted-foreground">
              Le code s’affiche uniquement chez l’acheteur.
            </p>
          ) : !handedOver && needsQr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrImageUrl(
                order.handover?.qrPayload ?? order.pickupReceipt.qrPayload,
                220,
              )}
              alt="QR remise"
              width={220}
              height={220}
              className="mx-auto rounded-2xl bg-white p-3"
            />
          ) : !handedOver ? null : (
            <div className="rounded-2xl border border-trust/30 bg-trust/10 px-4 py-8 text-sm font-semibold text-trust">
              Remise confirmée
              <p className="mt-1 text-[11px] font-normal text-muted-foreground">
                {new Date(order.pickupReceipt.redeemedAt!).toLocaleString(
                  "fr-FR",
                )}
              </p>
            </div>
          )}
          {isBuyer && needsQr ? (
            <Link
              href={`/api/orders/${order.id}/receipt`}
              target="_blank"
              className="mt-4 inline-flex h-9 cursor-pointer items-center rounded-lg bg-primary px-3 text-xs font-bold text-white"
            >
              Ouvrir le QR plein écran
            </Link>
          ) : null}
          {isBuyer && !needsQr && othersWaiting > 0 && order.handover ? (
            <Link
              href={`/orders/ticket/${order.handover.id}`}
              className="mt-4 inline-flex min-h-11 items-center text-xs font-bold text-primary"
            >
              {othersWaiting > 1
                ? `Encore ${othersWaiting} articles à remettre : voir leur QR`
                : "Encore 1 article à remettre : voir son QR"}
            </Link>
          ) : null}
          {order.handover && order.handover.orders.length > 0 ? (
            <ul className="mt-4 space-y-2 text-left">
              {order.handover.orders.map((item) => {
                const state = handoverState(item);
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-2 rounded-xl border border-border bg-background/50 px-3 py-2"
                  >
                    <div
                      className="size-9 shrink-0 rounded-lg bg-cover bg-center"
                      style={{
                        backgroundImage: `url(${mediaCoverUrl(item.product.images) ?? ""})`,
                      }}
                    />
                    <p className="min-w-0 flex-1 truncate text-xs font-semibold">
                      {item.product.title}
                    </p>
                    {variantLabel(item) ? (
                      <span className="shrink-0 text-[10px] text-muted-foreground">{variantLabel(item)}</span>
                    ) : null}
                    <span className="text-[10px] text-muted-foreground">
                      {state === "done" ? "OK" : state === "scanned" ? "À confirmer" : "À remettre"}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      )}

      {openIssue && (
        <div className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-amber-400">
            <AlertTriangle className="size-4" />
            Signalement : {statusWord("issue", openIssue.type)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {openIssue.description}
          </p>
          <PhotoRow photos={openIssue.photos} />
          <p className={`mt-2 text-[11px] font-semibold text-amber-300 ${issueRun ? "hidden" : ""}`}>
            Statut :{" "}
            {openIssue.returnState === "AUTHORIZED"
              ? isBuyer
                ? `Retour accepté. Rapportez l’article à ${order.shop.name}, dans son état d’origine, ou faites venir un livreur : la boutique confirmera l’avoir reçu.`
                : "Retour accepté : l’article doit revenir à la boutique"
              : openIssue.returnState === "RECEIVED" && openIssue.status !== "CHANGE_CONFIRMED"
                ? "Article rendu, reçu par la boutique"
                : (ISSUE_STATUS_LABELS[openIssue.status] ?? "En cours")}
          </p>
          {isBuyer && openIssue.status !== "CHANGE_CONFIRMED" ? (
            <IssueRun
              orderId={order.id}
              issueId={openIssue.id}
              viewer="BUYER"
              onRun={setIssueRun}
              returnState={openIssue.returnState}
              onReturnState={() => void load()}
            />
          ) : null}
          {openIssue.conversationId && (
            <Link
              href={`/messages/${openIssue.conversationId}`}
              className="mt-3 inline-flex text-xs font-bold text-primary"
            >
              Voir la conversation urgente →
            </Link>
          )}
        </div>
      )}

      {/* Livraison : l'historique est dans DeliveryTrackingPanel. */}
      {(order.fulfillmentType !== "DELIVERY" || order.status === "PENDING") && (
      <div className="mt-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-heading text-sm font-bold">Parcours du colis</h2>
          {liveTracking && liveEtaText && (
            <span className="rounded-full bg-trust/15 px-2.5 py-0.5 text-[10px] font-semibold text-trust">
              ETA estimée · {liveEtaText}
              {order.etaAt
                ? ` (~${new Date(order.etaAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })})`
                : ""}
            </span>
          )}
        </div>
        <ul className="space-y-3">
          {order.deliveryEvents.map((e, i) => {
            const isLast = i === order.deliveryEvents.length - 1;
            return (
              <li key={e.id} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className={cn(
                      "size-2.5 rounded-full",
                      isLast && liveTracking
                        ? "animate-pulse bg-trust"
                        : isLast
                          ? "bg-primary"
                          : "bg-muted/30",
                    )}
                  />
                  {(i < order.deliveryEvents.length - 1 ||
                    (liveTracking && isLast)) && (
                    <span
                      className={cn(
                        "w-px flex-1",
                        liveTracking && isLast
                          ? "bg-trust/40"
                          : "bg-white/10",
                      )}
                    />
                  )}
                </div>
                <div className="pb-3">
                  <p className="text-sm font-semibold">{orderStatusLabel(t, e.status)}</p>
                  {e.note && (
                    <p className="text-xs text-muted-foreground">{e.note}</p>
                  )}
                  <p className="text-[10px] text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("fr-FR")}
                  </p>
                </div>
              </li>
            );
          })}
          {liveTracking && (
            <li className="flex gap-3">
              <div className="flex flex-col items-center">
                <span className="size-2.5 animate-pulse rounded-full border-2 border-trust bg-transparent" />
              </div>
              <div className="pb-1">
                <p className="text-sm font-semibold text-trust">
                  Arrivée estimée
                </p>
                <p className="text-xs text-muted-foreground">
                  {liveEtaText
                    ? `Dans ~${liveEtaText}`
                    : "Calcul en cours…"}
                  {order.courierDistanceKm != null
                    ? ` · ${order.courierDistanceKm} km restants`
                    : ""}
                </p>
                {order.etaAt && (
                  <p className="text-[10px] text-muted-foreground">
                    ~{new Date(order.etaAt).toLocaleString("fr-FR")}
                  </p>
                )}
              </div>
            </li>
          )}
        </ul>
      </div>
      )}

      {canReport && (
        <div className="mt-6">
          {!showIssue ? (
            <Button
              variant="outline"
              className="h-11 w-full cursor-pointer gap-2 border-amber-500/40 text-amber-400"
              onClick={() => setShowIssue(true)}
            >
              <AlertTriangle className="size-4" />
              Signaler un souci (taille / erreur)
            </Button>
          ) : (
            <div className="space-y-3 rounded-2xl border border-amber-500/30 bg-surface p-4">
              <p className="text-xs text-muted-foreground">
                Le vendeur reçoit un message urgent. Il reste non lu jusqu&apos;à
                sa réponse ou confirmation du changement (délai 48 h après
                remise).
              </p>
              <select
                value={issueType}
                onChange={(e) => setIssueType(e.target.value)}
                className="h-10 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm"
              >
                {Object.entries(ISSUE_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <Textarea
                value={issueDesc}
                onChange={(e) => setIssueDesc(e.target.value)}
                placeholder="Ex. taille M trop petite, je veux du L…"
                className="min-h-24 bg-surface-2"
              />
              <PhotoInput
                max={ISSUE_PHOTOS_MAX}
                photos={issuePhotos}
                onChange={setIssuePhotos}
                label="Ajouter des photos (facultatif)"
              />
              <p className="text-xs text-muted-foreground">
                Gardez l&apos;article dans son état d&apos;origine et ne le renvoyez pas avant l&apos;accord de la boutique :
                c&apos;est elle qui vous propose de le rapporter ou non. Si vous faites venir un livreur, chaque trajet est à
                vos frais.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  className="flex-1 cursor-pointer"
                  onClick={() => setShowIssue(false)}
                >
                  Annuler
                </Button>
                <Button
                  disabled={busy}
                  className="flex-1 cursor-pointer bg-amber-500 text-black hover:bg-amber-400"
                  onClick={submitIssue}
                >
                  {busy ? "…" : "Envoyer l'urgence"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {canRefund && (
        <Button
          disabled={busy}
          variant="outline"
          className="mt-4 h-11 w-full cursor-pointer border-destructive/40 text-destructive"
          onClick={refund}
        >
          {busy ? "…" : "Demander un remboursement"}
        </Button>
      )}

      {handedOver && !canRefund && !order.supportRefund && (
        <p className="mt-4 text-center text-[11px] text-muted-foreground">
          Remise confirmée : l&apos;annulation est fermée. En cas de problème,
          utilisez « Signaler un souci » : l&apos;équipe Kwetu Shop peut accorder
          un remboursement.
        </p>
      )}
    </div>
  );
}

/** Remboursement après remise décidé par l'équipe Kwetu Shop. */
function SupportRefundCard({
  refund,
  shippingCents,
  isBuyer,
}: {
  refund: NonNullable<OrderDetail["supportRefund"]>;
  shippingCents: number;
  isBuyer: boolean;
}) {
  const amount = formatMoney(refund.refundCents, refund.currency);
  const pending = refund.status === "PENDING_FUNDS";
  const deadline = refund.dueDeadline
    ? new Date(refund.dueDeadline).toLocaleDateString("fr-FR")
    : null;
  const due =
    refund.sellerDueCents != null
      ? formatMoney(refund.sellerDueCents, refund.currency)
      : null;
  return (
    <div
      className={cn(
        "mb-4 rounded-2xl border p-4 text-sm",
        pending
          ? "border-amber-500/40 bg-amber-500/10"
          : "border-trust/40 bg-trust/10",
      )}
      role="status"
    >
      <p className="font-semibold">
        {pending
          ? `Remboursement de ${amount} accordé`
          : `${amount} remboursés${isBuyer ? " sur votre solde" : " au client"}`}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {pending
          ? isBuyer
            ? `La boutique doit d'abord rendre l'argent de la vente${deadline ? `, au plus tard le ${deadline}` : ""}. Vous serez remboursé automatiquement.`
            : `Il faut ${due ?? amount} sur votre portefeuille${deadline ? ` avant le ${deadline}` : ""}. Passé ce délai, vos boutiques sont suspendues.`
          : "Décision de l'équipe Kwetu Shop après le signalement."}
        {shippingCents > 0
          ? refund.shippingRefundCents > 0
            ? " Les frais de livraison sont inclus : le livreur n'a pas récupéré l'article."
            : " Les frais de livraison ne sont pas remboursés : le livreur avait récupéré l'article."
          : ""}
      </p>
      {pending && !isBuyer ? (
        <Link
          href="/wallet"
          className="mt-3 inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
        >
          Recharger mon portefeuille
        </Link>
      ) : null}
    </div>
  );
}

export default function OrderPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <OrderInner />
    </Suspense>
  );
}
