"use client";

import { mediaCoverUrl } from "@/lib/media";
import { variantLabel } from "@/lib/cart-variant";
import { OrderOptions } from "@/components/order-options";
import { OrderLots, type OrderLotLine } from "@/components/order-lots";
import { SettlementLines } from "@/components/settlement-lines";
import type { Settlement } from "@/lib/settlement";

import { usePageBack } from "@/components/back-nav-context";
import { ChangeCourierDialog } from "@/components/deliveries/change-courier-dialog";
import { useI18n } from "@/components/i18n-provider";
import { QrScanCamera } from "@/components/qr-scan-camera";
import { HandoverSteps, useHandover } from "@/components/seller/handover-steps";
import { ParcelLabelDialog, type ParcelLabelOrder } from "@/components/seller/parcel-label-dialog";
import { ShopMultiPicker } from "@/components/seller/shop-multi-picker";
import { ShopOrdersBlock } from "@/components/seller/shop-orders-block";
import { ShipButton } from "@/components/ship-button";
import { ShopHoursNotice } from "@/components/shop-hours-notice";
import type { ShopPickerShop } from "@/components/shop-picker";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FullScreen } from "@/components/ui/full-screen";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fetchJson } from "@/lib/fetch-json";
import { lossText, lossTitle, type LossView } from "@/lib/loss-view";
import { CANCEL_REASONS, isOrderCancellable, type CancelReasonCode } from "@/lib/order-cancel";
import { CancelRequestCard } from "@/components/cancel-request-card";
import {
  ORDER_UPDATED_EVENT,
  ORDER_UPDATED_STORAGE_KEY,
  notifyOrdersChanged,
} from "@/lib/order-events";
import { orderStep } from "@/lib/order-step";
import { orderStatusLabel } from "@/lib/order-status-label";
import { SHIPMENT_STATUS_LABEL, type ShipmentStatus } from "@/lib/shipments/rules";
import type { ShopHoursFields } from "@/lib/shop-hours";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import { fetchMyShops } from "@/lib/my-shops";
import { ArrowLeftRight, ChevronLeft, Loader2, Package, QrCode, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Shop = ShopPickerShop & { logoUrl?: string | null } & ShopHoursFields;
type ShopCount = { shopId: string; total: number; open: number };
type Order = {
  id: string;
  shopId: string;
  status: string;
  totalCents: number;
  amountCents: number;
  productCents?: number;
  saleFeeCents?: number;
  saleFeeBps?: number;
  settlement?: Settlement | null;
  fulfillmentType: string;
  courierId?: string | null;
  courierPickedUpAt?: string | null;
  /** Collecte entre boutiques : un livreur porte ce colis à la boutique qui expédie. */
  collectMissionId?: string | null;
  returnedAt?: string | null;
  returnDeclaredAt?: string | null;
  returnAuthorized?: boolean;
  /** Colis déclaré perdu ou abîmé par la société de livraison. */
  loss?: LossView | null;
  deliveryStage?: string | null;
  deliveryCommune: string | null;
  deliveryAddress: string | null;
  contactPhone: string | null;
  optionColor?: string | null;
  optionSize?: string | null;
  /** Accompagnements, suppléments et instructions du client. */
  selectedOptions?: unknown;
  buyerNote?: string | null;
  /** Lots vendus (pharmacie) : numéro et péremption. */
  lots?: OrderLotLine[];
  product: { title: string; images: string[] };
  buyer: { name: string; phone: string | null };
  courier: {
    passportPhotoUrl?: string | null;
    company?: { legalName: string } | null;
    id: string;
    name: string;
    phone?: string | null;
    address?: string | null;
  } | null;
  pickupReceipt: {
    code: string;
    redeemedAt: string | null;
    scannedAt: string | null;
  } | null;
  handover?: {
    id: string;
    code: string;
    completedAt: string | null;
    /** Colis pour une autre ville : géré dans « Expéditions ». */
    shipment?: { id: string; status: ShipmentStatus } | null;
  } | null;
};
type OrdersData = { scope: string; orders: Order[]; shopCounts: ShopCount[] };

const EMPTY_ORDERS: Order[] = [];
/** Commandes montrées dans le bloc d'une boutique avant « Voir les… ». */
const PER_BLOCK = 3;
const BLOCKS_STEP = 8;
const ORDERS_STEP = 20;
/** Même liste que le compteur « en cours » du serveur. */
const OPEN_STATUSES = new Set([
  "PAID",
  "ASSIGNED",
  "FULFILLING",
  "OUT_FOR_DELIVERY",
  "READY_FOR_PICKUP",
  "AWAITING_CONFIRM",
]);
const REASONS = Object.entries(CANCEL_REASONS) as [CancelReasonCode, { label: string }][];
const CHIP =
  "ss-press inline-flex min-h-9 cursor-pointer items-center rounded-[10px] border px-3 text-xs font-bold disabled:opacity-50";

/**
 * Commandes de la boutique, comme dans l'app : remise par scan du QR client
 * ou code saisi, une ou plusieurs boutiques à la fois (un bloc chacune).
 */
export default function VendorOrdersPage() {
  return (
    <Suspense fallback={null}>
      <VendorOrdersRoute />
    </Suspense>
  );
}

/** `?scan=1` : le scanner s'ouvre tout de suite (bouton du profil vendeur). */
function VendorOrdersRoute() {
  const scan = useSearchParams().get("scan") === "1";
  return <VendorOrders scan={scan} />;
}

function VendorOrders({ scan }: { scan: boolean }) {
  usePageBack({ fallbackHref: "/profile/settings/seller" });
  const { t } = useI18n();
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [platform, setPlatform] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Boutiques choisies ; vide = toutes. */
  const [picked, setPicked] = useState<string[]>([]);
  /** Choix avant « Voir les… commandes » d'un bloc, pour y revenir. */
  const [before, setBefore] = useState<string[]>([]);
  const [data, setData] = useState<OrdersData | null>(null);
  const [limit, setLimit] = useState({ blocks: BLOCKS_STEP, orders: ORDERS_STEP });
  const [changing, setChanging] = useState<{ id: string; title: string } | null>(null);
  const [scanInput, setScanInput] = useState("");
  const [scannerOpen, setScannerOpen] = useState(scan);
  const [labelOrder, setLabelOrder] = useState<ParcelLabelOrder | null>(null);
  const [cancelOrderId, setCancelOrderId] = useState<string | null>(null);
  const [coachSeen, setCoachSeen] = useState(false);
  const latest = useRef("");

  const chosen = useMemo(
    () => (shops ?? []).filter((shop) => picked.length === 0 || picked.includes(shop.id)),
    [shops, picked],
  );
  // Une seule boutique : liste simple. Plusieurs : un bloc par boutique.
  const activeShop = chosen.length === 1 ? chosen[0]! : null;
  const scope = activeShop
    ? activeShop.id
    : chosen.length === 0
      ? ""
      : picked.length
        ? chosen.map((shop) => shop.id).sort().join(",")
        : "all";

  const loadShops = useCallback(async () => {
    const { res, data: next } = await fetchMyShops<{ shops?: Shop[]; isPlatformOwner?: boolean }>();
    if (!res.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setShops(next?.shops ?? []);
    setPlatform(Boolean(next?.isPlatformOwner));
  }, []);

  const loadOrders = useCallback(async () => {
    if (!scope) return;
    const { res, data: next } = await fetchJson<{ orders?: Order[]; shopCounts?: ShopCount[] }>(
      `/api/orders?shopId=${encodeURIComponent(scope)}&status=all`,
      { cache: "no-store" },
    );
    // Réponse d'un choix de boutiques déjà quitté.
    if (latest.current !== scope) return;
    if (!res.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData({ scope, orders: next?.orders ?? [], shopCounts: next?.shopCounts ?? [] });
  }, [scope]);

  useEffect(() => {
    if (!userId) return;
    const start = () => void loadShops();
    start();
  }, [userId, loadShops]);

  useEffect(() => {
    latest.current = scope;
    if (!scope) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadOrders();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === ORDER_UPDATED_STORAGE_KEY && event.newValue) refresh();
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(ORDER_UPDATED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(ORDER_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [scope, loadOrders]);

  const current = data?.scope === scope ? data : null;
  const orders = current?.orders ?? EMPTY_ORDERS;
  const handover = useHandover(notifyOrdersChanged);

  // Blocs : d'abord les boutiques qui ont des commandes en cours, puis la plus
  // récemment active (les commandes arrivent déjà de la plus récente).
  const blocks = useMemo(() => {
    const byShop = new Map<string, Order[]>();
    for (const order of orders) {
      const list = byShop.get(order.shopId);
      if (list) list.push(order);
      else byShop.set(order.shopId, [order]);
    }
    const recency = new Map([...byShop.keys()].map((id, index) => [id, index]));
    const counts = new Map((current?.shopCounts ?? []).map((row) => [row.shopId, row]));
    const rank = (id: string) => recency.get(id) ?? Number.MAX_SAFE_INTEGER;
    return chosen
      .filter((shop) => picked.length > 0 || counts.has(shop.id))
      .map((shop) => {
        const list = byShop.get(shop.id) ?? EMPTY_ORDERS;
        const isOpen = (order: Order) => OPEN_STATUSES.has(order.status);
        return {
          shop,
          open: counts.get(shop.id)?.open ?? 0,
          total: counts.get(shop.id)?.total ?? 0,
          preview: [...list.filter(isOpen), ...list.filter((o) => !isOpen(o))].slice(0, PER_BLOCK),
        };
      })
      .sort(
        (a, b) =>
          Number(b.open > 0) - Number(a.open > 0) || rank(a.shop.id) - rank(b.shop.id),
      );
  }, [orders, current?.shopCounts, chosen, picked]);

  function choose(ids: string[], from: string[] = []) {
    setBefore(from);
    setPicked(ids);
    setLimit({ blocks: BLOCKS_STEP, orders: ORDERS_STEP });
  }

  function closeHandover() {
    // Code refusé : on le garde, il suffit souvent de corriger une lettre.
    if (handover.phase.kind !== "error") setScanInput("");
    handover.reset();
  }

  function closeAll() {
    closeHandover();
    setScannerOpen(false);
  }

  async function setStatus(orderId: string, status: string) {
    const { res, data: next } = await fetchJson<{ error?: string }>(
      `/api/orders/${orderId}/events`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      },
    );
    if (!res.ok) {
      toast.error(next?.error ?? "Échec");
      return;
    }
    toast.success(`Statut : ${orderStatusLabel(t, status)}`);
    void loadOrders();
  }

  async function assignCourier(orderId: string, courierId?: string) {
    const { res, data: next } = await fetchJson<{
      error?: string;
      eta?: { etaText: string; distanceKm: number; pickupKm?: number };
      order?: {
        courier?: { name: string; address?: string | null } | null;
      };
    }>(`/api/orders/${orderId}/assign-courier`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(courierId ? { courierId } : { auto: true }),
    });
    if (!res.ok) {
      toast.error(next?.error ?? "Assignation impossible");
      return;
    }
    const c = next?.order?.courier;
    const who = c
      ? `${c.name}${c.address ? ` · ${c.address}` : ""}`
      : "Livreur";
    toast.success(
      next?.eta
        ? next.eta.pickupKm != null
          ? `${who} · à ${next.eta.pickupKm} km du Business · livraison ≈ ${next.eta.etaText}`
          : `${who} · ${next.eta.distanceKm} km · ETA ${next.eta.etaText}`
        : `${who} assigné`,
    );
    void loadOrders();
  }

  /** Le livreur ne rapporte pas un colis sans l'accord de la boutique. */
  async function authorizeReturn(orderId: string) {
    const { res, data } = await fetchJson<{ error?: string }>(`/api/orders/${orderId}/authorize-return`, {
      method: "POST",
    });
    if (!res.ok) {
      toast.error(data?.error ?? "Autorisation impossible");
      return;
    }
    toast.success("Retour autorisé : le livreur est prévenu");
    void loadOrders();
  }

  async function confirmReturn(orderId: string) {
    if (!window.confirm("Vous avez bien le colis en main ?")) return;
    const { res, data } = await fetchJson<{ error?: string }>(`/api/orders/${orderId}/confirm-return`, {
      method: "POST",
    });
    if (!res.ok) {
      toast.error(data?.error ?? "Confirmation impossible");
      return;
    }
    toast.success("Retour confirmé");
    void loadOrders();
  }

  /** Une commande, dans la liste simple comme dans le bloc d'une boutique. */
  function renderOrder(o: Order) {
    const redeemed = Boolean(o.pickupReceipt?.redeemedAt);
    const awaitingClient =
      o.status === "AWAITING_CONFIRM" || Boolean(o.pickupReceipt?.scannedAt && !redeemed);
    const date = (iso: string | null | undefined) => (iso ? new Date(iso) : null);
    // Le livreur a le colis : annulation après son retour seulement.
    const withCourier = Boolean(o.courierPickedUpAt && !o.returnedAt);
    const canCancel = !withCourier && isOrderCancellable(
      o.status,
      date(o.pickupReceipt?.redeemedAt),
      date(o.pickupReceipt?.scannedAt),
    );
    const closed = !OPEN_STATUSES.has(o.status) && o.status !== "FAILED";
    const shipment = o.handover?.shipment;
    const failed = withCourier && o.deliveryStage === "DELIVERY_FAILED";
    const askedBack = failed && !shipment && Boolean(o.returnDeclaredAt) && !o.returnAuthorized;
    const delivering =
      o.fulfillmentType === "DELIVERY" && !redeemed && !awaitingClient && !closed && !shipment && !o.loss;
    return (
      <article key={o.id} className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3">
        <div className="flex gap-2.5">
          {mediaCoverUrl(o.product.images) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaCoverUrl(o.product.images) ?? undefined} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
          ) : (
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted">
              <Package className="size-5 text-muted-foreground" />
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
            <div className="flex items-start gap-2">
              <h3 className="line-clamp-2 min-w-0 flex-1 text-sm font-extrabold break-words text-foreground">
                {o.product.title}
              </h3>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold",
                  OPEN_STATUSES.has(o.status) ? "bg-primary/15 text-primary" : "bg-muted",
                )}
              >
                {orderStatusLabel(t, orderStep(o))}
              </span>
            </div>
            {variantLabel(o) ? (
              <p className="text-xs font-bold text-foreground">{variantLabel(o)}</p>
            ) : null}
            <OrderOptions selectedOptions={o.selectedOptions} buyerNote={o.buyerNote} />
            <OrderLots lots={o.lots} />
            <p className="break-words">
              {o.buyer.name} ·{" "}
              <span className="whitespace-nowrap">{o.contactPhone || o.buyer.phone || "—"}</span>
            </p>
            <p>
              {shipment
                ? "Envoi vers une autre ville"
                : o.fulfillmentType === "DELIVERY"
                  ? "Livraison"
                  : "Retrait au Business"}{" "}
              ·{" "}
              {formatMoney(o.totalCents || o.amountCents)}
            </p>
            {o.settlement ? <SettlementLines settlement={o.settlement} /> : null}
            {o.deliveryAddress ? (
              <p>{[o.deliveryCommune, o.deliveryAddress].filter(Boolean).join(" — ")}</p>
            ) : null}
            {shipment && !closed ? (
              <p className="font-semibold text-primary">{SHIPMENT_STATUS_LABEL[shipment.status]}</p>
            ) : null}
            {o.courier ? (
              <div className="flex items-center gap-2">
                {o.courier.passportPhotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={o.courier.passportPhotoUrl}
                    alt={`Photo de ${o.courier.name}`}
                    className="size-10 rounded-full object-cover"
                  />
                ) : null}
                <div>
                  <p className="font-semibold text-trust">
                    Livreur : {o.courier.name}
                    {o.courier.phone ? ` · ${o.courier.phone}` : ""}
                  </p>
                  {o.courier.company ? <p>{o.courier.company.legalName}</p> : null}
                  {o.loss ? null : (
                    <p className="text-muted-foreground">Vérification facultative : seul le scan du QR libère le colis.</p>
                  )}
                </div>
              </div>
            ) : null}
            {awaitingClient ? (
              <p className="font-semibold text-amber-600 dark:text-amber-400">
                Remis : le client doit confirmer dans Kuetu Shop
              </p>
            ) : null}
            {redeemed ? <p className="font-semibold text-trust">Livré, confirmé par le client</p> : null}
            {o.loss ? (
              <p className="font-semibold text-amber-600 dark:text-amber-400">
                {lossTitle(o.loss)}. {lossText(o.loss, "SHOP")}
              </p>
            ) : null}
            {failed ? (
              <p className="font-semibold text-amber-600 dark:text-amber-400">
                {shipment
                  ? "Livraison échouée : le colis revient au point de retrait, qui confirmera l'avoir reçu"
                  : askedBack
                    ? "Le livreur demande à rapporter le colis"
                    : o.returnAuthorized
                      ? "Retour autorisé : confirmez quand vous avez le colis en main"
                      : "Livraison échouée : le livreur a encore le colis"}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {askedBack ? (
            <button
              type="button"
              className={cn(CHIP, "border-transparent bg-primary text-primary-foreground")}
              onClick={() => void authorizeReturn(o.id)}
            >
              Autoriser le retour
            </button>
          ) : null}
          {failed && !shipment ? (
            <button
              type="button"
              className={cn(
                CHIP,
                askedBack ? "border-border hover:bg-muted" : "border-transparent bg-primary text-primary-foreground",
              )}
              onClick={() => void confirmReturn(o.id)}
            >
              J&apos;ai reçu le retour
            </button>
          ) : null}
          <Link href={`/orders/${o.id}`} className={cn(CHIP, "border-border no-underline hover:bg-muted")}>
            Suivi
          </Link>
          {shipment ? (
            <Link
              href={`/shops/shipments?id=${shipment.id}`}
              className={cn(
                CHIP,
                "no-underline",
                closed ? "border-border hover:bg-muted" : "border-transparent bg-primary text-primary-foreground",
              )}
            >
              Expédition
            </Link>
          ) : null}
          {o.pickupReceipt && !redeemed && !awaitingClient && !closed && !shipment ? (
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className={cn(CHIP, "gap-1.5 border-transparent bg-primary text-primary-foreground")}
            >
              <QrCode className="size-3.5" />
              Remettre
            </button>
          ) : null}
          {shipment && !closed && o.collectMissionId ? (
            <button
              type="button"
              onClick={() =>
                setLabelOrder({
                  id: o.id,
                  productTitle: o.product.title,
                  shopName: shops?.find((shop) => shop.id === o.shopId)?.name,
                })
              }
              className={cn(CHIP, "border-transparent bg-trust text-trust-foreground")}
            >
              Étiquette colis (collecte)
            </button>
          ) : null}
          {delivering ? (
            <>
              <button
                type="button"
                onClick={() =>
                  setLabelOrder({
                    id: o.id,
                    productTitle: o.product.title,
                    shopName: shops?.find((shop) => shop.id === o.shopId)?.name,
                  })
                }
                className={cn(CHIP, "border-transparent bg-trust text-trust-foreground")}
              >
                Étiquette colis
              </button>
              {/* Colis chez le livreur : seule une remise en main propre le fait changer de mains. */}
              {withCourier ? null : (
                <>
                  <button
                    type="button"
                    onClick={() => void assignCourier(o.id)}
                    className={cn(CHIP, "border-transparent bg-muted")}
                  >
                    Auto-livreur
                  </button>
                  {/* Livreurs proches classés par le serveur, avec la distance. */}
                  <button
                    type="button"
                    onClick={() => setChanging({ id: o.id, title: o.product.title })}
                    className={cn(CHIP, "gap-1.5 border-border hover:bg-muted")}
                  >
                    <ArrowLeftRight className="size-3.5" />
                    {o.courier ? "Changer de livreur" : "Choisir le livreur"}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void setStatus(o.id, "FAILED")}
                className={cn(CHIP, "border-transparent bg-muted")}
              >
                Échec
              </button>
            </>
          ) : null}
          {canCancel ? (
            <button
              type="button"
              onClick={() => setCancelOrderId(o.id)}
              className={cn(CHIP, "border-live/40 text-live hover:bg-live/10")}
            >
              Annuler
            </button>
          ) : null}
        </div>
        {/* Colis parti ou déjà remis : l'annulation se demande à Kuetu Shop. */}
        {!canCancel && o.status !== "CANCELLED" && o.status !== "REFUNDED" ? (
          <div className="mt-2">
            <CancelRequestCard orderId={o.id} lazy={!withCourier} />
          </div>
        ) : null}
      </article>
    );
  }

  const allLabel = platform ? "Tous les Business" : "Tous mes Business";
  const many = (shops?.length ?? 0) > 1;
  const firstSale =
    Boolean(activeShop) &&
    orders.length > 0 &&
    orders.length <= 3 &&
    orders.some((order) => OPEN_STATUSES.has(order.status) && !order.handover?.shipment);

  function body() {
    if (failed && !current) {
      return (
        <div role="alert" className="mx-auto flex w-full max-w-sm flex-col gap-3.5 py-8 text-center">
          <p className="text-sm leading-5 text-muted-foreground">
            Commandes impossibles à charger. Vérifie ta connexion.
          </p>
          <ShipButton
            label="Réessayer"
            variant="ghost"
            onClick={() => void (shops ? loadOrders() : loadShops())}
          />
        </div>
      );
    }
    if (!shops || (scope && !current)) {
      return (
        <div role="status" aria-label="Chargement" className="flex justify-center py-10">
          <Loader2 className="size-7 animate-spin text-primary" />
        </div>
      );
    }
    if (shops.length === 0) {
      return (
        <div className="mx-auto flex w-full max-w-sm flex-col gap-3.5 py-8 text-center">
          <p className="text-sm text-muted-foreground">Tu n’as pas encore de Business.</p>
          <ShipButton label="Ouvrir mon Business" href="/onboarding" />
        </div>
      );
    }
    const more = (remaining: number, onMore: () => void) =>
      remaining > 0 ? (
        <ShipButton label={`Voir plus (${remaining})`} variant="ghost" onClick={onMore} />
      ) : null;
    if (!activeShop && blocks.length > 0) {
      return (
        <>
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            {blocks.slice(0, limit.blocks).map(({ shop, open, total, preview }) => (
              <ShopOrdersBlock
                key={shop.id}
                name={shop.name}
                ownerName={platform ? shop.owner?.name : null}
                logoUrl={shop.logoUrl}
                open={open}
                total={total}
                onSeeAll={total > preview.length ? () => choose([shop.id], picked) : undefined}
              >
                {preview.map(renderOrder)}
              </ShopOrdersBlock>
            ))}
          </div>
          {more(blocks.length - limit.blocks, () =>
            setLimit((prev) => ({ ...prev, blocks: prev.blocks + BLOCKS_STEP })),
          )}
        </>
      );
    }
    if (orders.length === 0) {
      return <p className="py-10 text-center text-sm text-muted-foreground">Aucune commande</p>;
    }
    return (
      <>
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          {orders.slice(0, limit.orders).map(renderOrder)}
        </div>
        {more(orders.length - limit.orders, () =>
          setLimit((prev) => ({ ...prev, orders: prev.orders + ORDERS_STEP })),
        )}
      </>
    );
  }

  const codeForm = (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        handover.submit(scanInput, "typed");
      }}
    >
      <Input
        value={scanInput}
        onChange={(event) => setScanInput(event.target.value)}
        placeholder="CS-AB12CD"
        aria-label="Code de remise"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        className="h-12 flex-1 rounded-xl bg-card px-3.5"
      />
      <ShipButton
        type="submit"
        label="Valider"
        variant="green"
        disabled={!scanInput.trim() || !current}
        className="w-auto shrink-0"
      />
    </form>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-1.5 pb-8 md:px-8">
      <div>
        <h1 className="font-heading text-[26px] leading-tight font-extrabold">Commandes Business</h1>
        <p className="mt-1 text-xs text-muted-foreground">Scan QR / code pour confirmer la remise</p>
        <ShopHoursNotice hours={activeShop} className="mt-2" />
      </div>

      <section
        aria-label="Valider une remise"
        className="flex flex-col gap-2.5 rounded-2xl border border-primary/35 bg-primary/10 p-3.5"
      >
        <h2 className="text-xs font-extrabold text-primary">Valider une remise</h2>
        <div className="grid gap-2.5 md:grid-cols-2 md:items-end md:gap-4">
          <ShipButton
            label="Scanner le QR du client"
            icon={QrCode}
            disabled={!scope}
            onClick={() => setScannerOpen(true)}
          />
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">Ou saisis le code écrit sous le QR :</p>
            {codeForm}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Après confirmation, le client ne peut plus demander de remboursement.
        </p>
      </section>

      {firstSale && activeShop && !coachSeen ? (
        <FirstSaleCoach key={activeShop.id} shopId={activeShop.id} onDone={() => setCoachSeen(true)} />
      ) : null}

      {many ? (
        <ShopMultiPicker
          shops={shops!}
          value={picked}
          onChange={(ids) => choose(ids)}
          allLabel={allLabel}
          showOwner={platform}
        />
      ) : null}
      {many && activeShop ? (
        <button
          type="button"
          onClick={() => choose(before)}
          className="flex min-h-10 cursor-pointer items-center gap-1.5 self-start pr-3 text-[13px] font-bold"
        >
          <ChevronLeft className="size-4 text-muted-foreground" />
          {before.length > 0 ? `Retour aux ${before.length} Business choisis` : allLabel}
        </button>
      ) : null}

      {body()}

      <FullScreen
        open={scannerOpen || handover.phase.kind !== "idle"}
        onClose={() => {
          if (handover.phase.kind !== "checking") closeAll();
        }}
        label="Remise d’une commande"
      >
        {handover.phase.kind !== "idle" ? (
          <HandoverSteps
            handover={handover}
            againLabel={scannerOpen ? "Scanner la commande suivante" : "Commande suivante"}
            onAgain={closeHandover}
            onClose={closeAll}
          />
        ) : scannerOpen ? (
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-3.5">
            <div className="flex items-center gap-3">
              <h2 className="min-w-0 flex-1 text-xl font-extrabold">Scanner le QR du client</h2>
              <button
                type="button"
                onClick={closeAll}
                aria-label="Fermer le scanner"
                className="grid size-10 cursor-pointer place-items-center rounded-full bg-muted"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="text-sm leading-5 text-muted-foreground">
              Le client ouvre sa commande et montre son « Code de remise ». Place-le dans le cadre.
            </p>
            <QrScanCamera
              className="flex-1"
              onScan={(value) => handover.submit(value, "camera")}
            />
            <p className="text-sm text-muted-foreground">
              Le QR ne passe pas ? Saisis le code écrit dessous.
            </p>
            {codeForm}
          </div>
        ) : null}
      </FullScreen>

      <ParcelLabelDialog order={labelOrder} onClose={() => setLabelOrder(null)} />
      {changing ? (
        <ChangeCourierDialog
          orderId={changing.id}
          title={changing.title}
          onClose={() => setChanging(null)}
          onDone={() => void loadOrders()}
        />
      ) : null}
      <CancelDialog
        key={cancelOrderId ?? "none"}
        orderId={cancelOrderId}
        onClose={() => setCancelOrderId(null)}
        onDone={() => {
          setCancelOrderId(null);
          void loadOrders();
        }}
      />
    </div>
  );
}

/** Première vente d'une boutique : les trois étapes, une seule fois. */
function FirstSaleCoach({ shopId, onDone }: { shopId: string; onDone: () => void }) {
  const key = `first-sale-coach:${shopId}`;
  const [seen] = useState(() => {
    try {
      return Boolean(localStorage.getItem(key));
    } catch {
      return true;
    }
  });
  if (seen) return null;
  return (
    <section className="rounded-2xl border border-trust/40 bg-trust/10 p-4">
      <h2 className="text-base font-extrabold">Première vente</h2>
      <ol className="mt-2 list-decimal space-y-1 pl-4 text-sm">
        <li>Scanne le QR du client</li>
        <li>Choisis l’article remis s’il y en a plusieurs</li>
        <li>Le client confirme : tu es payé</li>
      </ol>
      <p className="mt-2 text-[13px] leading-[18px] text-muted-foreground">
        L’argent reste bloqué jusqu’à la confirmation du client.
      </p>
      <ShipButton
        label="J’ai compris"
        variant="green"
        className="mt-3"
        onClick={() => {
          try {
            localStorage.setItem(key, "1");
          } catch {
            /* navigation privée */
          }
          onDone();
        }}
      />
    </section>
  );
}

function CancelDialog({
  orderId,
  onClose,
  onDone,
}: {
  orderId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<CancelReasonCode>("OUT_OF_STOCK");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!orderId) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string; message?: string }>(
      `/api/orders/${orderId}/vendor-cancel`,
      {
        method: "POST",
        pin: { title: "Annuler et rembourser le client", amounts: [] },
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, note: note.trim() || undefined }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Annulation impossible");
      return;
    }
    toast.success(data?.message ?? "Commande annulée — client remboursé");
    notifyWalletUpdated();
    onDone();
  }

  return (
    <Dialog open={orderId !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showCloseButton={false} className="rounded-[20px] p-5">
        <DialogTitle className="text-lg font-extrabold">Annuler la commande</DialogTitle>
        <DialogDescription className="-mt-2">
          Le client sera remboursé et recevra un message d’excuse avec le motif.
        </DialogDescription>
        <div role="radiogroup" aria-label="Motif" className="flex flex-wrap gap-1.5">
          {REASONS.map(([code, meta]) => (
            <button
              key={code}
              type="button"
              role="radio"
              aria-checked={reason === code}
              onClick={() => setReason(code)}
              className={cn(
                CHIP,
                "border-transparent",
                reason === code ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {meta.label}
            </button>
          ))}
        </div>
        <Textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Précision optionnelle"
          aria-label="Précision optionnelle"
          className="min-h-20 rounded-xl bg-muted"
        />
        <div className="flex flex-col gap-2">
          <ShipButton label="Annuler et rembourser" variant="danger" busy={busy} onClick={() => void submit()} />
          <ShipButton label="Garder la commande" variant="ghost" disabled={busy} onClick={onClose} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
