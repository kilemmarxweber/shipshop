"use client";

import { askConfirm } from "@/lib/confirm";
import { useLeaveGuard } from "@/components/back-nav-context";
import { mediaCoverUrl } from "@/lib/media";

import { variantLabel } from "@/lib/cart-variant";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cartAmounts } from "@/lib/wallet-pin/cart-amounts";
import {
  clearPaymentIdempotencyKey,
  fetchPaymentJson,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { composePhone, isValidContactPhone, splitPhone } from "@/lib/phone";
import { formatMoney } from "@/lib/utils";
import { ProductPriceTag } from "@/components/product-price-tag";
import { notifyCartUpdated } from "@/lib/cart-events";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import { useI18n } from "@/components/i18n-provider";
import { FulfillmentForm, type FulfillmentState } from "@/components/fulfillment-form";
import { InsufficientFundsSheet } from "@/components/insufficient-funds-sheet";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { flushCreatorVisits } from "@/lib/creator-attribution";

type CartItem = {
  id: string;
  productId: string;
  quantity: number;
  optionColor?: string | null;
  optionSize?: string | null;
  variantKey?: string;
  /** Options choisies : une ligne par combinaison (le prix les comprend). */
  optionIds?: string[];
  options?: { name: string; priceCents: number }[];
  /** Option épuisée, retirée ou manquante : le paiement refusera la ligne. */
  optionsProblem?: string | null;
  buyerNote?: string | null;
  /** Son propre article : à retirer, le paiement le refuse. */
  own?: boolean;
  product: {
    id: string;
    title: string;
    priceCents: number;
    compareAtCents?: number | null;
    promoPercent?: number | null;
    currency?: string;
    images: string[];
    status: string;
    quantity?: number;
    shop: { id: string; name: string; slug: string };
  };
};

type CartPayload = {
  items?: CartItem[];
  totalCents?: number;
  count?: number;
  error?: string;
  needed?: number;
  balance?: number;
};

export default function CartPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { data: session, isPending } = authClient.useSession();
  const [items, setItems] = useState<CartItem[]>([]);
  const [totalCents, setTotalCents] = useState(0);
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef("");
  const [busy, setBusy] = useState(false);
  useLeaveGuard({ busy });
  // La page reste en mémoire après la navigation : le bouton redevient actif au retour.
  useEffect(() => () => setBusy(false), []);
  const [showTopUp, setShowTopUp] = useState(false);
  const [needed, setNeeded] = useState(0);
  const [balance, setBalance] = useState(0);
  const [profilePhone, setProfilePhone] = useState("");
  /** Article payé seul ; null : tout le panier. */
  const [onlyId, setOnlyId] = useState<string | null>(null);
  const [fulfillment, setFulfillment] = useState<FulfillmentState>({
    fulfillmentType: "PICKUP",
    deliveryCityId: null,
    deliveryCity: "",
    deliveryAddress: "",
    deliveryCommune: "",
    deliveryQuartier: "",
    deliveryAvenue: "",
    deliveryParcelle: "",
    deliveryLat: null,
    deliveryLng: null,
    contactPhone: "",
    shippingCents: 0,
    distanceKm: null,
    quoteError: null,
  });

  // Une ligne retirée entre-temps : on revient à tout le panier.
  const single = items.find((item) => item.id === onlyId) ?? null;
  const paying = single ? [single] : items;
  const payingCents = single
    ? single.product.priceCents * Math.max(1, single.quantity ?? 1)
    : totalCents;
  const cartItemIds = single ? [single.id] : undefined;
  // Le bouton et la confirmation annoncent le même débit, devise par devise.
  const delivery = fulfillment.fulfillmentType === "DELIVERY";
  const amounts = cartAmounts(
    paying.map((item) => ({
      currency: item.product.currency,
      priceCents: item.product.priceCents,
      quantity: item.quantity,
    })),
    delivery ? fulfillment.shippingCents : 0,
    fulfillment.shippingFees,
  );
  // Toutes les boutiques dans une autre ville : le transport se paie après la pesée.
  const allLater =
    delivery && fulfillment.trips?.length === new Set(paying.map((item) => item.product.shop.id)).size;
  const hasOwn = paying.some((item) => item.own);

  async function loadCart() {
    const { res, data } = await fetchJson<CartPayload>("/api/cart");
    if (!res.ok) {
      setItems([]);
      setTotalCents(0);
      return;
    }
    setItems(data?.items ?? []);
    setTotalCents(data?.totalCents ?? 0);
  }

  useEffect(() => {
    if (isPending) return;
    if (!session) {
      setLoading(false);
      return;
    }
    const key = session.user.id;
    // Retour sur la page : le contenu est déjà là, on le rafraîchit sans l'effacer.
    if (loadedFor.current !== key) setLoading(true);
    loadCart()
      .catch(() => {
        setItems([]);
        setTotalCents(0);
      })
      .finally(() => {
        loadedFor.current = key;
        setLoading(false);
      });
    fetchJson<{ user?: { phone?: string | null } }>("/api/profile")
      .then(({ data }) => {
        const phone = data?.user?.phone ?? "";
        setProfilePhone(phone);
        if (phone) {
          setFulfillment((f) => ({
            ...f,
            contactPhone: f.contactPhone || phone,
          }));
        }
      })
      .catch(() => undefined);
  }, [session, isPending]);

  async function removeItem(item: CartItem) {
    const sure = await askConfirm({
      title: `${t("cart.removeAria")} ?`,
      description: item.product.title,
      confirmLabel: t("cart.removeAria"),
      cancelLabel: t("common.back"),
    });
    if (!sure) return;
    setBusy(true);
    const { res, data } = await fetchJson<CartPayload>(
      `/api/cart?id=${encodeURIComponent(item.id)}&productId=${encodeURIComponent(item.productId)}&variant=${encodeURIComponent(item.variantKey ?? "")}`,
      { method: "DELETE" },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Suppression impossible");
      return;
    }
    setItems(data?.items ?? []);
    setTotalCents(data?.totalCents ?? 0);
    notifyCartUpdated(data?.count ?? data?.items?.length ?? 0);
    toast.success("Retiré du panier");
  }

  async function setQuantity(item: CartItem, quantity: number) {
    const next = Number.isFinite(quantity) ? Math.trunc(quantity) : 1;
    if (next < 1) {
      await removeItem(item);
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<CartPayload>("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: item.productId,
        quantity: next,
        optionColor: item.optionColor,
        optionSize: item.optionSize,
        // Même combinaison d'options : la même ligne.
        optionIds: item.optionIds ?? [],
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Quantité impossible");
      return;
    }
    setItems(data?.items ?? []);
    setTotalCents(data?.totalCents ?? 0);
    notifyCartUpdated(data?.count ?? 0);
  }

  async function cancelCart() {
    const sure = await askConfirm({
      title: `${t("cart.cancelCart")} ?`,
      confirmLabel: t("cart.cancelCart"),
      cancelLabel: t("common.back"),
    });
    if (!sure) return;
    setBusy(true);
    const { res, data } = await fetchJson<CartPayload>("/api/cart?all=1", {
      method: "DELETE",
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Annulation impossible");
      return;
    }
    setItems([]);
    setTotalCents(0);
    notifyCartUpdated(0);
    toast.success("Panier annulé");
  }

  async function confirmPurchase() {
    const contactPhone = (() => {
      const parts = splitPhone(fulfillment.contactPhone);
      return composePhone(parts.dial, parts.national);
    })();
    if (!isValidContactPhone(contactPhone)) {
      toast.error("Indiquez un téléphone de contact avec l’indicatif pays");
      return;
    }
    if (
      fulfillment.fulfillmentType === "DELIVERY" &&
      !fulfillment.deliveryCity.trim()
    ) {
      toast.error("Ville de livraison obligatoire");
      return;
    }
    if (fulfillment.fulfillmentType === "DELIVERY" && fulfillment.quoteError) {
      toast.error(fulfillment.quoteError);
      return;
    }
    setBusy(true);
    const intent = "checkout";
    const left = items.length - paying.length;
    const idempotencyKey = paymentIdempotencyKey(intent);
    let res: Response;
    let data: CartPayload & {
      error?: string;
      code?: string;
      needed?: number;
      balance?: number;
      orders?: { id: string }[];
      tickets?: { id: string }[];
      checkoutId?: string;
    };
    try {
      // Liens de promoteurs ouverts avant la connexion : enregistrés avant de payer.
      await flushCreatorVisits();
      const paid = await fetchPaymentJson<typeof data>(
        "/api/cart/checkout",
        {
          method: "POST",
          idempotencyKey,
          replayScope: "CHECKOUT",
          pin: {
            title: "Payer ma commande",
            amounts,
          },
          body: JSON.stringify({
            fulfillmentType: fulfillment.fulfillmentType,
            deliveryCityId: fulfillment.deliveryCityId || null,
            deliveryCity: fulfillment.deliveryCity || null,
            deliveryAddress: fulfillment.deliveryAddress || null,
            deliveryCommune: fulfillment.deliveryCommune || null,
            deliveryQuartier: fulfillment.deliveryQuartier || null,
            deliveryAvenue: fulfillment.deliveryAvenue || null,
            deliveryParcelle: fulfillment.deliveryParcelle || null,
            deliveryLat: fulfillment.deliveryLat,
            deliveryLng: fulfillment.deliveryLng,
            transportMode: fulfillment.transportMode ?? null,
            transportOnQuote: fulfillment.onQuoteCity === fulfillment.deliveryCity,
            groupTransport: fulfillment.groupTransport === true,
            expectedShippingCents:
              fulfillment.fulfillmentType === "DELIVERY" ? fulfillment.shippingCents : null,
            contactPhone,
            cartItemIds,
            idempotencyKey,
          }),
        },
      );
      res = paid.res;
      data = paid.data;
    } catch (error) {
      setBusy(false);
      toast.error(
        error instanceof Error
          ? error.message
          : "Connexion interrompue — vérifiez vos commandes",
      );
      return;
    }
    // Payé : le bouton reste occupé jusqu'à l'ouverture de la commande (pas de second achat).
    if (!res.ok) setBusy(false);

    if (res.status === 402) {
      toast.error(data?.error ?? t("cart.insufficient"));
      setNeeded(data?.needed ?? payingCents + fulfillment.shippingCents);
      setBalance(data?.balance ?? 0);
      setShowTopUp(true);
      return;
    }
    if (!res.ok) {
      // La réponse d'un paiement précédent s'était perdue : le prochain essai est un nouvel achat.
      if (data?.code === "ALREADY_PAID") clearPaymentIdempotencyKey(intent);
      toast.error(data?.error ?? "Paiement impossible");
      if (data?.code === "SHIPPING_CHANGED") {
        setFulfillment((current) => ({ ...current, quoteTick: (current.quoteTick ?? 0) + 1 }));
      }
      await loadCart();
      return;
    }
    clearPaymentIdempotencyKey(intent);
    notifyWalletUpdated();
    notifyCartUpdated(left);
    const ticket = data?.tickets?.[0]?.id;
    const first = data?.orders?.[0]?.id;
    // Plusieurs boutiques : une seule facture, un seul QR (comme dans l'app).
    const next =
      data?.checkoutId && (data.tickets?.length ?? 0) > 1
        ? `/orders/checkout/${data.checkoutId}`
        : ticket
      ? `/orders/ticket/${ticket}`
      : first
        ? `/orders/${first}`
        : "/orders";
    // Comme l'app : un message, puis la commande s'ouvre aussitôt.
    toast.success(
      fulfillment.fulfillmentType === "PICKUP"
        ? "Payé — présente le QR au Business"
        : allLater
          ? "Payé — le Business va peser ton colis"
          : "Payé — suis le colis et le QR de remise",
    );
    router.push(next);
  }

  if (isPending || loading) {
    return <PageLoader />;
  }

  if (!session) {
    return (
      <div className="flex min-h-full flex-1 flex-col px-4 pt-3 md:px-8">
        <h1 className="font-heading text-[1.75rem] font-extrabold tracking-tight">
          {t("cart.title")}
        </h1>
        <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
          <ShoppingCart className="mb-3 size-9 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{t("cart.guestHint")}</p>
          <Link
            href="/auth/login"
            className="mt-4 inline-flex h-12 items-center justify-center rounded-2xl bg-trust px-6 text-sm font-bold text-white"
          >
            {t("auth.login")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 pb-6 pt-3 md:px-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-[1.75rem] font-extrabold tracking-tight">{t("cart.title")}</h1>
          <p className="text-xs text-muted-foreground">
            {items.length}{" "}
            {items.length > 1 ? t("cart.itemOther") : t("cart.itemOne")}
            {" · "}
            {t("cart.perShopQr")}
          </p>
        </div>
        {items.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={cancelCart}
            className="gap-1.5 text-muted-foreground"
          >
            <X className="size-4" />
            {t("common.cancel")}
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface px-4 py-12 text-center">
          <p className="text-sm text-muted-foreground">{t("cart.empty")}</p>
          <Link
            href="/discover"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {t("nav.discover")}
          </Link>
        </div>
      ) : (
        <>
          <ul className="space-y-4">
            {Array.from(
              items.reduce((map, item) => {
                const key = item.product.shop.id;
                const list = map.get(key) ?? [];
                list.push(item);
                map.set(key, list);
                return map;
              }, new Map<string, CartItem[]>()),
            ).map(([shopId, shopItems]) => (
              <li key={shopId} className="space-y-2">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  @{shopItems[0]?.product.shop.name} · 1 QR
                </p>
                {shopItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3"
                  >
                    <Link
                      href={`/product/${item.product.id}`}
                      className="size-14 shrink-0 rounded-xl bg-cover bg-center"
                      style={{
                        backgroundImage: `url(${mediaCoverUrl(item.product.images)})`,
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {item.product.title}
                      </p>
                      {variantLabel(item) ? (
                        <p className="text-xs text-muted-foreground">{variantLabel(item)}</p>
                      ) : null}
                      {item.options?.length ? (
                        <p className="text-xs break-words text-muted-foreground">
                          {item.options.map((option) => option.name).join(", ")}
                        </p>
                      ) : null}
                      {item.buyerNote ? (
                        <p className="text-[11px] break-words text-muted-foreground italic">« {item.buyerNote} »</p>
                      ) : null}
                      {item.optionsProblem ? (
                        <p className="text-[11px] text-destructive">{item.optionsProblem}</p>
                      ) : null}
                      <ProductPriceTag
                        priceCents={
                          item.product.priceCents *
                          Math.max(1, item.quantity ?? 1)
                        }
                        currency={item.product.currency}
                        compareAtCents={
                          item.product.compareAtCents
                            ? item.product.compareAtCents *
                              Math.max(1, item.quantity ?? 1)
                            : null
                        }
                        promoPercent={item.product.promoPercent}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {formatMoney(
                          item.product.priceCents,
                          item.product.currency,
                        )}{" "}
                        × {item.quantity ?? 1}
                      </p>
                      {item.own ? (
                        <p className="text-[11px] text-destructive">{t("buy.ownItem")}</p>
                      ) : null}
                      {items.length > 1 && !item.own ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setOnlyId(single?.id === item.id ? null : item.id)}
                          className="mt-1 text-[11px] font-bold text-trust underline-offset-2 hover:underline"
                          aria-pressed={single?.id === item.id}
                        >
                          {single?.id === item.id ? t("cart.payWholeCart") : t("cart.payOnly")}
                        </button>
                      ) : null}
                      {item.product.status !== "ACTIVE" && (
                        <p className="text-[11px] text-destructive">
                          {t("cart.unavailable")}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void setQuantity(
                            item,
                            (item.quantity ?? 1) - 1,
                          )
                        }
                        className="grid size-9 place-items-center rounded-full border border-border"
                        aria-label="Moins"
                      >
                        <Minus className="size-4" />
                      </button>
                      <span className="min-w-7 text-center text-sm font-bold">
                        {item.quantity ?? 1}
                      </span>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          (item.product.quantity != null &&
                            (item.quantity ?? 1) >= item.product.quantity)
                        }
                        onClick={() =>
                          void setQuantity(
                            item,
                            (item.quantity ?? 1) + 1,
                          )
                        }
                        className="grid size-9 place-items-center rounded-full border border-border"
                        aria-label="Plus"
                      >
                        <Plus className="size-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeItem(item)}
                      className="grid size-9 place-items-center rounded-full border border-border text-muted-foreground hover:text-destructive"
                      aria-label={t("cart.removeAria")}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </li>
            ))}
          </ul>

          <div className="mt-6 space-y-3">
            <FulfillmentForm
              compact
              cartPlan
              cartItemIds={cartItemIds}
              parcels={[...new Set(paying.map((item) => item.product.shop.id))].map((shopId) => ({
                shopId,
                items: paying
                  .filter((item) => item.product.shop.id === shopId)
                  .map(({ productId, quantity }) => ({ productId, quantity: Math.max(1, quantity ?? 1) })),
              }))}
              productCents={payingCents}
              defaultPhone={profilePhone}
              value={fulfillment}
              onChange={setFulfillment}
            />
            <div className="rounded-2xl border border-border bg-surface p-4">
            {single ? (
              <p className="mb-2 text-xs text-muted-foreground">
                {single.product.title} — {t("cart.payingOnly")}
              </p>
            ) : null}
            <Button
              disabled={busy || hasOwn}
              onClick={confirmPurchase}
              className="h-auto min-h-12 w-full whitespace-normal bg-gradient-to-r from-[#ff5722] to-[#ff7a45] py-2 text-base font-bold"
            >
              {busy
                ? t("product.processing")
                : hasOwn
                  ? t("cart.removeOwn")
                  : `${t(!delivery ? "cart.payAtShop" : allLater ? "cart.payItems" : "cart.payWithDelivery")} · ${amounts
                    .map(({ cents, currency }) => formatMoney(cents, currency))
                    .join(" + ")}`}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={cancelCart}
              className="mt-2 w-full text-muted-foreground"
            >
              {t("cart.cancelCart")}
            </Button>
          </div>
          </div>
        </>
      )}

      <InsufficientFundsSheet
        open={showTopUp}
        onOpenChange={setShowTopUp}
        neededCents={needed}
        balanceCents={balance}
        onFunded={() => {
          setShowTopUp(false);
          void confirmPurchase();
        }}
      />
    </div>
  );
}
