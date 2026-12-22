"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MessageCircle, ShoppingBag, CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import {
  clearPaymentIdempotencyKey,
  fetchPaymentJson,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { composePhone, isValidContactPhone, splitPhone } from "@/lib/phone";
import { colorHex } from "@/lib/product-options";
import { formatMoney, cn } from "@/lib/utils";
import { ProductPriceTag } from "@/components/product-price-tag";
import { CART_UPDATED_EVENT, notifyCartUpdated } from "@/lib/cart-events";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import { qrImageUrl } from "@/lib/handover";
import { AuthInline } from "@/components/auth-inline";
import { FulfillmentForm, type FulfillmentState } from "@/components/fulfillment-form";
import { WalletInlineTopUp } from "@/components/wallet-inline-topup";
import { FoxDispatchOverlay } from "@/components/fox-dispatch-overlay";
import { useI18n } from "@/components/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { AddToCartButton } from "@/components/motion/add-to-cart-button";
import { FavoriteHeart } from "@/components/motion/favorite-heart";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  inspectImageUrls,
  ProductImageZoom,
} from "@/components/product-image-zoom";
import { toggleFavorite, type FavoriteState } from "@/lib/favorite-client";
import { holdFeedAudio } from "@/lib/feed-audio-focus";
import { ShopHoursNotice } from "@/components/shop-hours-notice";
import { VendorNetLine } from "@/components/vendor-net-line";
import type { ShopHoursFields } from "@/lib/shop-hours";
import { usePartnerAccount } from "@/lib/use-work-account";

export type BuyProductTarget = {
  id: string;
  title: string;
  priceCents: number;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  currency?: string;
  images: string[];
  quantity?: number;
  soldCount?: number;
  colors: string[];
  sizes: string[];
  favoritedByMe?: boolean;
  favoritesCount?: number;
  shop: { id: string; name: string; ownerUserId?: string | null } & ShopHoursFields;
};

type Props = {
  product: BuyProductTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Live : ne pas couper le son de la page (voix du vendeur). */
  keepPageAudio?: boolean;
  /** Le mur ou la boutique derrière suit le signet touché ici. */
  onFavoriteChange?: (productId: string, next: FavoriteState) => void;
};

const NO_FAVORITE: FavoriteState = { favoritedByMe: false, favoritesCount: 0 };

const emptyFulfillment = (): FulfillmentState => ({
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
});

/** Partenaire de livraison : la fiche s'ouvre en lecture, sans achat. */
export function BuyProductSheet(props: Props) {
  const partner = usePartnerAccount();
  return partner ? <PartnerProductOpen {...props} /> : <BuyProductSheetBody {...props} />;
}

function PartnerProductOpen({ product, open, onOpenChange }: Props) {
  const router = useRouter();
  useEffect(() => {
    if (!open || !product) return;
    onOpenChange(false);
    router.push(`/product/${product.id}`);
  }, [open, product, onOpenChange, router]);
  return null;
}

function BuyProductSheetBody({
  product,
  open,
  onOpenChange,
  keepPageAudio = false,
  onFavoriteChange,
}: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const [chatBusy, setChatBusy] = useState(false);
  const [fulfillment, setFulfillment] = useState(emptyFulfillment);
  const [color, setColor] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [needFunds, setNeedFunds] = useState<{
    needed: number;
    balance: number;
  } | null>(null);
  const [paid, setPaid] = useState<{
    orderId: string;
    qrPayload?: string;
    handoverId?: string;
  } | null>(null);
  const [foxOpen, setFoxOpen] = useState(false);
  const paidAfterFox = useRef<{
    orderId: string;
    qrPayload?: string;
    handoverId?: string;
  } | null>(null);
  const [inCart, setInCart] = useState(false);
  const [cartHasItems, setCartHasItems] = useState(false);
  const [afterCart, setAfterCart] = useState(false);
  const [cartQty, setCartQty] = useState(1);
  const [soldCount, setSoldCount] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [shopHours, setShopHours] = useState<ShopHoursFields | null>(null);
  const [favorite, setFavorite] = useState<FavoriteState>(NO_FAVORITE);

  useEffect(() => {
    if (keepPageAudio) return;
    holdFeedAudio(open);
    return () => holdFeedAudio(false);
  }, [open, keepPageAudio]);

  useEffect(() => {
    if (!open || !product) return;
    setFulfillment(emptyFulfillment());
    setColor(product.colors[0] ?? null);
    setSize(product.sizes[0] ?? null);
    setNeedFunds(null);
    setPaid(null);
    setAfterCart(false);
    setSoldCount(product.soldCount ?? 0);
    setRemaining(product.quantity ?? 0);
    setShopHours(product.shop);
    setFavorite({
      favoritedByMe: Boolean(product.favoritedByMe),
      favoritesCount: product.favoritesCount ?? 0,
    });
    const productId = product.id;
    fetchJson<{
      product?: {
        soldCount?: number;
        quantity?: number;
        favoritedByMe?: boolean;
        favoritesCount?: number;
        shop?: ShopHoursFields;
      };
    }>(`/api/products/${productId}`)
      .then(({ data }) => {
        if (!data?.product) return;
        setSoldCount(data.product.soldCount ?? 0);
        if (typeof data.product.quantity === "number") {
          setRemaining(data.product.quantity);
        }
        if (data.product.shop) setShopHours(data.product.shop);
        if (typeof data.product.favoritedByMe === "boolean") {
          setFavorite({
            favoritedByMe: data.product.favoritedByMe,
            favoritesCount: data.product.favoritesCount ?? 0,
          });
        }
      })
      .catch(() => undefined);
  }, [open, product]);

  useEffect(() => {
    if (!open || !session || !product) {
      setInCart(false);
      setCartHasItems(false);
      return;
    }
    const productId = product.id;
    function applyCart(
      items: { productId?: string; quantity?: number }[],
      count?: number,
    ) {
      const list = items ?? [];
      setCartHasItems((count ?? list.length) > 0);
      const line = list.find((item) => item.productId === productId);
      setInCart(Boolean(line));
      setCartQty(Math.max(1, line?.quantity ?? 1));
    }
    fetchJson<{
      items?: { productId?: string; quantity?: number }[];
      count?: number;
    }>("/api/cart")
      .then(({ data }) => applyCart(data?.items ?? [], data?.count))
      .catch(() => undefined);
    const onCart = (event: Event) => {
      const count = (event as CustomEvent<{ count?: number }>).detail?.count;
      if (typeof count === "number") {
        setCartHasItems(count > 0);
        if (count === 0) setInCart(false);
      }
    };
    window.addEventListener(CART_UPDATED_EVENT, onCart);
    return () => window.removeEventListener(CART_UPDATED_EVENT, onCart);
  }, [open, session, product]);

  useEffect(() => {
    if (!open || !session) return;
    fetchJson<{ user?: { phone?: string | null } }>("/api/profile")
      .then(({ data }) => {
        const phone = data?.user?.phone ?? "";
        if (phone) {
          setFulfillment((f) => ({ ...f, contactPhone: f.contactPhone || phone }));
        }
      })
      .catch(() => undefined);
  }, [open, session]);

  async function pay() {
    if (!product) return;
    if (!session) return;
    if (product.colors.length && !color) {
      toast.error(t("product.color"));
      return;
    }
    if (product.sizes.length && !size) {
      toast.error(t("product.size"));
      return;
    }
    const contactPhone = (() => {
      const parts = splitPhone(fulfillment.contactPhone);
      return composePhone(parts.dial, parts.national);
    })();
    if (!isValidContactPhone(contactPhone)) {
      toast.error(t("buy.phoneRequired"));
      return;
    }
    if (
      fulfillment.fulfillmentType === "DELIVERY" &&
      fulfillment.deliveryLat == null &&
      // Autre ville : le colis va chez le transporteur, l'adresse GPS est inutile.
      !fulfillment.trips?.length
    ) {
      toast.error(t("buy.gpsRequired"));
      return;
    }
    if (fulfillment.fulfillmentType === "DELIVERY" && fulfillment.quoteError) {
      toast.error(fulfillment.quoteError);
      return;
    }
    setLoading(true);
    const intent = `order:${product.id}`;
    const idempotencyKey = paymentIdempotencyKey(intent);
    let res: Response;
    let data: {
      error?: string;
      needed?: number;
      balance?: number;
      order?: {
        id: string;
        handoverId?: string | null;
        pickupReceipt?: { qrPayload?: string } | null;
        handover?: { id: string; qrPayload: string } | null;
      };
    };
    try {
      const paid = await fetchPaymentJson<typeof data>("/api/orders", {
        method: "POST",
        idempotencyKey,
        replayScope: "ORDER",
        body: JSON.stringify({
          productId: product.id,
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
          contactPhone,
          optionColor: color,
          optionSize: size,
          idempotencyKey,
        }),
      });
      res = paid.res;
      data = paid.data;
    } catch (error) {
      setLoading(false);
      toast.error(
        error instanceof Error
          ? error.message
          : t("buy.payFailed"),
      );
      return;
    }
    setLoading(false);
    if (res.status === 402) {
      toast.error(data?.error ?? t("product.insufficientTitle"));
      setNeedFunds({
        needed: data?.needed ?? product.priceCents + fulfillment.shippingCents,
        balance: data?.balance ?? 0,
      });
      return;
    }
    if (!res.ok) {
      toast.error(data?.error ?? t("buy.payFailed"));
      return;
    }
    clearPaymentIdempotencyKey(intent);
    notifyWalletUpdated();
    const order = data?.order;
    paidAfterFox.current = order?.id
      ? {
          orderId: order.id,
          qrPayload:
            order.handover?.qrPayload ?? order.pickupReceipt?.qrPayload,
          handoverId: order.handover?.id ?? order.handoverId ?? undefined,
        }
      : null;
    setFoxOpen(true);
  }

  async function onFavorite() {
    if (!product) return;
    if (!session) {
      toast.error(t("buy.loginTitle"));
      return;
    }
    const id = product.id;
    const ok = await toggleFavorite({ id, ...favorite }, (next) => {
      setFavorite(next);
      onFavoriteChange?.(id, next);
    });
    if (!ok) toast.error(t("feed.favFailed"));
  }

  async function startChat() {
    if (!product || chatBusy) return;
    if (!session) {
      toast.error(t("buy.loginTitle"));
      return;
    }
    setChatBusy(true);
    try {
      const { res, data } = await fetchJson<{
        conversation?: { id: string };
        error?: string;
      }>("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopId: product.shop.id,
          productId: product.id,
          message: `${t("shop.interestedIn")} ${product.title}.`,
        }),
      });
      if (!res.ok || !data?.conversation?.id) {
        throw new Error(data?.error ?? t("feed.conversationFailed"));
      }
      onOpenChange(false);
      router.push(`/messages/${data.conversation.id}`);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : t("feed.conversationFailed"),
      );
    } finally {
      setChatBusy(false);
    }
  }

  /** `true` seulement si le serveur a accepté : le bouton montre alors la coche. */
  async function addToCart(): Promise<boolean> {
    if (!product || !session) return false;
    const { res, data } = await fetchJson<{
      error?: string;
      count?: number;
      items?: { productId?: string; quantity?: number }[];
    }>("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: product.id }),
    });
    if (!res.ok) {
      toast.error(data?.error ?? t("buy.payFailed"));
      return false;
    }
    const qty =
      data?.items?.find((item) => item.productId === product.id)?.quantity ?? 1;
    notifyCartUpdated(data?.count);
    setInCart(true);
    setCartHasItems(true);
    setCartQty(qty);
    // L'écran « ajouté » s'affiche après la coche (onSettled du bouton).
    return true;
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className={cn(
          "app-sheet-width gap-0 overflow-hidden border-border bg-background p-0 shadow-[0_0_80px_rgba(255,87,34,0.12)]",
          "data-[side=bottom]:inset-x-0 data-[side=bottom]:top-auto data-[side=bottom]:bottom-0",
          "data-[side=bottom]:h-auto data-[side=bottom]:rounded-t-3xl data-[side=bottom]:border-t",
          needFunds
            ? "data-[side=bottom]:max-h-[min(68dvh,26rem)]"
            : "data-[side=bottom]:max-h-[min(82dvh,36rem)]",
        )}
      >
        {product ? (
          <>
            <div className="flex min-h-[16rem] flex-1">
              <div className="relative w-[28%] max-w-[6.75rem] shrink-0 self-stretch overflow-hidden rounded-tl-[1.35rem] bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={inspectImageUrls(product.images)[0] ?? ""}
                  alt=""
                  className="absolute inset-0 size-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => void onFavorite()}
                  aria-pressed={favorite.favoritedByMe}
                  aria-label={t(favorite.favoritedByMe ? "feed.favRemove" : "feed.favAdd")}
                  className={cn(
                    "absolute top-2 left-2 z-10 grid size-9 cursor-pointer place-items-center rounded-full bg-black/45 backdrop-blur transition hover:scale-105 active:scale-95",
                    favorite.favoritedByMe ? "text-[#FFD600]" : "text-white",
                  )}
                >
                  <FavoriteHeart
                    kind="favorite"
                    liked={favorite.favoritedByMe}
                    className="size-4"
                  />
                </button>
                <ProductImageZoom
                  images={product.images}
                  alt={product.title}
                  trigger="button"
                  className="absolute right-2 bottom-2 z-10"
                  hint={t("buy.zoomHint")}
                  openLabel={t("buy.zoomOpen")}
                  closeLabel={t("buy.zoomClose")}
                  sold={soldCount}
                  remaining={remaining}
                  taking={inCart ? cartQty : 1}
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <SheetHeader className="shrink-0 space-y-0 px-3 py-3 pr-11 text-left">
                  <SheetTitle className="truncate font-heading text-sm font-bold leading-tight">
                    {product.title}
                  </SheetTitle>
                  <ProductPriceTag
                    priceCents={product.priceCents}
                    currency={product.currency}
                    compareAtCents={product.compareAtCents}
                    promoPercent={product.promoPercent}
                  />
                  {/* « Vous encaissez… » : pour le vendeur seulement, jamais l'acheteur. */}
                  {session && product.shop.ownerUserId === session.user.id ? (
                    <VendorNetLine
                      priceCents={product.priceCents}
                      currency={product.currency}
                      className="mt-1 text-[11px] leading-snug text-muted-foreground"
                    />
                  ) : null}
                  <ShopHoursNotice hours={shopHours ?? product.shop} className="mt-1" />
                  {!paid ? (
                    <div className="mt-2 flex flex-wrap gap-2 *:flex-auto">
                      <Link
                        href={`/product/${product.id}`}
                        onClick={() => onOpenChange(false)}
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                          "h-9 gap-1.5 text-xs font-semibold",
                        )}
                      >
                        <Eye className="size-3.5" />
                        {t("buy.viewProduct")}
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={chatBusy}
                        onClick={() => void startChat()}
                        className="h-9 gap-1.5 text-xs font-semibold"
                      >
                        <MessageCircle className="size-3.5" />
                        {t("buy.chat")}
                      </Button>
                    </div>
                  ) : null}
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-3">
                {paid ? (
                  <div className="space-y-3 text-center">
                    <p className="text-sm font-semibold text-trust">
                      {t("buy.buyOk")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {t("buy.shopQr")} — {t("buy.qrUntilLast")}
                    </p>
                    {paid.qrPayload ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={qrImageUrl(paid.qrPayload, 180)}
                        alt=""
                        width={180}
                        height={180}
                        className="mx-auto rounded-2xl bg-white p-2"
                      />
                    ) : null}
                    <Link
                      href={
                        paid.handoverId
                          ? `/orders/ticket/${paid.handoverId}`
                          : `/orders/${paid.orderId}`
                      }
                      className="inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-bold text-white"
                    >
                      {t("buy.shopQr")}
                    </Link>
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full"
                      onClick={() => onOpenChange(false)}
                    >
                      {t("buy.keepScrolling")}
                    </Button>
                  </div>
                ) : !session ? (
                  <AuthInline holdMedia={!keepPageAudio} />
                ) : (
                  <div className="space-y-4">
                    {needFunds ? (
                      <WalletInlineTopUp
                        neededCents={needFunds.needed}
                        balanceCents={needFunds.balance}
                        currency={product.currency}
                        onFunded={() => {
                          setNeedFunds(null);
                          void pay();
                        }}
                      />
                    ) : null}
                    {!needFunds && product.colors.length > 0 ? (
                      <div>
                        <p className="mb-2 text-xs font-semibold">
                          {t("product.color")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {product.colors.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setColor(c)}
                              className={cn(
                                "size-10 rounded-full border",
                                color === c
                                  ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
                                  : "border-border",
                              )}
                              style={{ backgroundColor: colorHex(c) }}
                              aria-label={c}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {!needFunds && product.sizes.length > 0 ? (
                      <div>
                        <p className="mb-2 text-xs font-semibold">
                          {t("product.size")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {product.sizes.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setSize(s)}
                              className={cn(
                                "min-h-11 min-w-11 rounded-xl border px-3 py-2 text-xs font-bold",
                                size === s
                                  ? "border-primary bg-primary text-white"
                                  : "border-border bg-surface-2",
                              )}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {!needFunds ? (
                      <FulfillmentForm
                        compact
                        parcels={[{ shopId: product.shop.id, items: [{ productId: product.id, quantity: 1 }] }]}
                        productCents={product.priceCents}
                        currency={product.currency}
                        value={fulfillment}
                        onChange={setFulfillment}
                      />
                    ) : null}
                  </div>
                )}
                </div>
              </div>
            </div>
            {session && !needFunds && !paid ? (
              <SheetFooter className="flex shrink-0 flex-col gap-2 border-t border-border bg-background/92 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:flex-col">
                {afterCart ? (
                  <>
                    <p className="text-center text-sm font-semibold">
                      {cartQty > 1
                        ? `${t("buy.alreadyInCart")} · ×${cartQty}`
                        : t("buy.addedCart")}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-11 w-full font-semibold"
                      onClick={() => onOpenChange(false)}
                    >
                      {t("buy.keepScrolling")}
                    </Button>
                    <Link
                      href="/cart"
                      className={cn(
                        buttonVariants({ variant: "default" }),
                        "h-12 w-full text-base font-bold",
                      )}
                    >
                      {t("buy.goCart")}
                    </Link>
                  </>
                ) : (
                  <>
                    <div className="grid w-full grid-cols-2 gap-2">
                      <AddToCartButton
                        onAdd={addToCart}
                        onSettled={() => setAfterCart(true)}
                        holdMs={900}
                        className="h-12 gap-1.5 font-semibold"
                        icon={<CalendarCheck className="size-4" />}
                        label={inCart ? `${t("buy.reserve")} +1` : t("buy.reserve")}
                        busyLabel={t("product.adding")}
                        addedLabel={t("product.added")}
                      />
                      <Button
                        type="button"
                        disabled={loading || cartHasItems}
                        onClick={() => void pay()}
                        className="h-12 gap-1.5 text-base font-bold"
                      >
                        <ShoppingBag className="size-4" />
                        {loading ? t("product.processing") : t("buy.cta")}
                      </Button>
                    </div>
                    {cartHasItems ? (
                      <>
                        <p className="text-center text-[11px] text-muted-foreground">
                          {t("buy.payUseCart")}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-10"
                            onClick={() => onOpenChange(false)}
                          >
                            {t("buy.keepScrolling")}
                          </Button>
                          <Link
                            href="/cart"
                            className={cn(
                              buttonVariants({ variant: "outline" }),
                              "h-10",
                            )}
                          >
                            {t("buy.goCart")}
                          </Link>
                        </div>
                      </>
                    ) : null}
                  </>
                )}
              </SheetFooter>
            ) : null}
          </>
        ) : null}
      </SheetContent>
      <FoxDispatchOverlay
        open={foxOpen}
        onFinished={() => {
          setFoxOpen(false);
          setPaid(paidAfterFox.current);
        }}
      />
    </Sheet>
  );
}
