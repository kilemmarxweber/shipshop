"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MessageCircle, ShoppingBag, CalendarCheck, Zap } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { colorHex } from "@/lib/product-options";
import { cn } from "@/lib/utils";
import { ProductPriceTag } from "@/components/product-price-tag";
import { CART_UPDATED_EVENT, notifyCartUpdated } from "@/lib/cart-events";
import { AuthInline } from "@/components/auth-inline";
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
import { isOwnProduct } from "@/lib/own-product";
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
  const [color, setColor] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [inCart, setInCart] = useState(false);
  const [cartQty, setCartQty] = useState(1);
  const [soldCount, setSoldCount] = useState(0);
  const [remaining, setRemaining] = useState(0);
  /** Choix obligatoire (accompagnement…) : il se fait sur la fiche. */
  const [mustChoose, setMustChoose] = useState(false);
  const [buying, setBuying] = useState(false);
  const [reserving, setReserving] = useState(false);
  const [shopHours, setShopHours] = useState<ShopHoursFields | null>(null);
  const [favorite, setFavorite] = useState<FavoriteState>(NO_FAVORITE);

  useEffect(() => {
    if (keepPageAudio) return;
    holdFeedAudio(open);
    return () => holdFeedAudio(false);
  }, [open, keepPageAudio]);

  useEffect(() => {
    if (!open || !product) return;
    setColor(product.colors[0] ?? null);
    setSize(product.sizes[0] ?? null);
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
        optionGroups?: { required?: boolean }[];
      };
    }>(`/api/products/${productId}`)
      .then(({ data }) => {
        if (!data?.product) return;
        setMustChoose(Boolean(data.product.optionGroups?.some((group) => group.required)));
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
      return;
    }
    const productId = product.id;
    function applyCart(items: { productId?: string; quantity?: number }[]) {
      const list = items ?? [];
      const line = list.find((item) => item.productId === productId);
      setInCart(Boolean(line));
      setCartQty(Math.max(1, line?.quantity ?? 1));
    }
    fetchJson<{
      items?: { productId?: string; quantity?: number }[];
    }>("/api/cart")
      .then(({ data }) => applyCart(data?.items ?? []))
      .catch(() => undefined);
    const onCart = (event: Event) => {
      const count = (event as CustomEvent<{ count?: number }>).detail?.count;
      if (count === 0) setInCart(false);
    };
    window.addEventListener(CART_UPDATED_EVENT, onCart);
    return () => window.removeEventListener(CART_UPDATED_EVENT, onCart);
  }, [open, session, product]);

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

  /** Ouvre la discussion avec la boutique, à propos de cet article. */
  async function openShopChat(message: string): Promise<string> {
    const { res, data } = await fetchJson<{
      conversation?: { id: string };
      error?: string;
    }>("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopId: product?.shop.id,
        productId: product?.id,
        message,
      }),
    });
    if (!res.ok || !data?.conversation?.id) {
      throw new Error(data?.error ?? t("feed.conversationFailed"));
    }
    return data.conversation.id;
  }

  async function startChat() {
    if (!product || chatBusy) return;
    if (!session) {
      toast.error(t("buy.loginTitle"));
      return;
    }
    setChatBusy(true);
    try {
      const id = await openShopChat(`${t("shop.interestedIn")} ${product.title}.`);
      onOpenChange(false);
      router.push(`/messages/${id}`);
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
    if (mustChoose) {
      toast.info("Choisis tes options sur la fiche de l’article");
      onOpenChange(false);
      router.push(`/product/${product.id}`);
      return false;
    }
    const { res, data } = await fetchJson<{
      error?: string;
      count?: number;
      items?: { productId?: string; quantity?: number }[];
    }>("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: product.id,
        quantity: 1,
        increment: true,
        optionColor: color,
        optionSize: size,
      }),
    });
    if (!res.ok) {
      toast.error(data?.error ?? t("buy.payFailed"));
      return false;
    }
    // Toutes les variantes de l'article.
    const qty =
      data?.items
        ?.filter((item) => item.productId === product.id)
        .reduce((sum, item) => sum + (item.quantity ?? 1), 0) || 1;
    notifyCartUpdated(data?.count);
    setInCart(true);
    setCartQty(qty);
    return true;
  }

  /** « Acheter » : au sac, puis le panier valide un ou plusieurs achats. */
  async function buyNow() {
    setBuying(true);
    try {
      if (!(await addToCart())) return;
      onOpenChange(false);
      router.push("/cart");
    } finally {
      setBuying(false);
    }
  }

  /** « Réserver » : au sac, et le vendeur est prévenu par message. */
  async function reserve() {
    if (!product) return;
    setReserving(true);
    try {
      if (!(await addToCart())) return;
      const details = [
        size ? `${t("product.size")} ${size}` : "",
        color ? `${t("product.color")} ${color}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      const id = await openShopChat(
        `${t("buy.reserveMessage")} « ${product.title} »${details ? ` (${details})` : ""}.`,
      ).catch(() => null);
      toast.success(t(id ? "buy.reserved" : "buy.addedCart"));
      onOpenChange(false);
      if (id) router.push(`/messages/${id}`);
    } finally {
      setReserving(false);
    }
  }

  const soldOut = product?.quantity != null && remaining <= 0;
  const own = Boolean(session && isOwnProduct(product?.shop.ownerUserId, session.user.id));
  const busy = buying || reserving || chatBusy;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className={cn(
          "app-sheet-width gap-0 overflow-hidden border-border bg-background p-0 shadow-[0_0_80px_rgba(255,87,34,0.12)]",
          "data-[side=bottom]:inset-x-0 data-[side=bottom]:top-auto data-[side=bottom]:bottom-0",
          "data-[side=bottom]:h-auto data-[side=bottom]:rounded-t-3xl data-[side=bottom]:border-t",
          "data-[side=bottom]:max-h-[min(82dvh,36rem)]",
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
                  {own ? (
                    <VendorNetLine
                      shopId={product.shop.id}
                      priceCents={product.priceCents}
                      currency={product.currency}
                      className="mt-1 text-[11px] leading-snug text-muted-foreground"
                    />
                  ) : null}
                  <ShopHoursNotice hours={shopHours ?? product.shop} className="mt-1" />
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
                    </div>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-3">
                {!session ? (
                  <AuthInline holdMedia={!keepPageAudio} />
                ) : (
                  <div className="space-y-4">
                    {product.colors.length > 0 ? (
                      <div>
                        <p className="mb-2 text-xs font-semibold">
                          {t("product.color")}
                          {color ? ` · ${color}` : ""}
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
                              aria-pressed={color === c}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {product.sizes.length > 0 ? (
                      <div>
                        <p className="mb-2 text-xs font-semibold">
                          {t("product.size")}
                          {size ? ` · ${size}` : ""}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {product.sizes.map((s) => (
                            <button
                              key={s}
                              type="button"
                              aria-pressed={size === s}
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

                  </div>
                )}
                </div>
              </div>
            </div>
            {own ? (
              <p className="shrink-0 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-muted-foreground">
                {t("buy.ownItem")}
              </p>
            ) : session ? (
              <SheetFooter className="flex shrink-0 flex-col gap-2 border-t border-border bg-background/92 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:flex-col">
                <div className="grid w-full grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void startChat()}
                    className="h-11 gap-1.5 font-semibold"
                  >
                    <MessageCircle className="size-4" />
                    {t("buy.chat")}
                  </Button>
                  <Button
                    type="button"
                    disabled={busy || soldOut}
                    onClick={() => void reserve()}
                    className="h-11 gap-1.5 bg-trust font-semibold text-trust-foreground hover:bg-trust/90"
                  >
                    <CalendarCheck className="size-4" />
                    {reserving ? t("product.adding") : t("buy.reserve")}
                  </Button>
                </div>
                <Button
                  type="button"
                  disabled={busy || soldOut}
                  onClick={() => void buyNow()}
                  className="h-12 w-full gap-1.5 text-base font-bold"
                >
                  <Zap className="size-4" />
                  {soldOut
                    ? t("buy.soldOut")
                    : buying
                      ? t("product.adding")
                      : t("buy.cta")}
                </Button>
                <AddToCartButton
                  onAdd={addToCart}
                  onSettled={() => onOpenChange(false)}
                  holdMs={700}
                  variant="outline"
                  disabled={busy || soldOut}
                  className="h-11 w-full font-semibold"
                  icon={<ShoppingBag className="size-4" />}
                  label={
                    inCart
                      ? `${t("buy.bagOnly")} · ×${cartQty}`
                      : t("buy.bagOnly")
                  }
                  busyLabel={t("product.adding")}
                  addedLabel={t("product.added")}
                />
              </SheetFooter>
            ) : null}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
