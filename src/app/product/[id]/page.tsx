"use client";

import { AuthInline } from "@/components/auth-inline";
import { useDraftLevel, usePageBack } from "@/components/back-nav-context";
import { CurrencyPicker } from "@/components/currency-picker";
import { FeedSoundtrackPlayer } from "@/components/feed-soundtrack-player";
import { soundOf } from "@/lib/video-mix/client";
import { useSilenceWhile } from "@/lib/use-silence-while";
import { SoundCredit } from "@/components/sound-credit";
import { FulfillmentForm, type FulfillmentState } from "@/components/fulfillment-form";
import { useI18n } from "@/components/i18n-provider";
import { InsufficientFundsSheet } from "@/components/insufficient-funds-sheet";
import { MediaUploader } from "@/components/media-uploader";
import { ProductMeasuresFields } from "@/components/product-measures-fields";
import { PageLoader } from "@/components/page-loader";
import { ProductCommentsSheet } from "@/components/product-comments-sheet";
import { ProductCommerceTools } from "@/components/product-commerce-tools";
import { ProductImageCarousel } from "@/components/product-image-carousel";
import { LongVideoCard } from "@/components/video/long-video-card";
import { ProductLongVideoSection } from "@/components/video/long-video-player";
import { ProductImageZoom, zoomablePhotoUrls } from "@/components/product-image-zoom";
import { ProductPriceTag } from "@/components/product-price-tag";
import { ReportButton } from "@/components/report-button";
import { ShareMenu } from "@/components/share-menu";
import { ShopBrand } from "@/components/shop-brand";
import { ShopHoursNotice } from "@/components/shop-hours-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { DEFAULT_VIDEO_SOUND } from "@/components/video-sound-button";
import { authClient } from "@/lib/auth-client";
import { CART_UPDATED_EVENT, notifyCartUpdated } from "@/lib/cart-events";
import {
  flushCreatorVisits,
  rememberCreatorVisit,
} from "@/lib/creator-attribution";
import { toggleFavorite } from "@/lib/favorite-client";
import { fetchJson } from "@/lib/fetch-json";
import { errorScreenText, errorText, networkKind, type ErrorKind } from "@/lib/errors";
import Link from "next/link";
import { formatMeasures, measuresError, pickMeasures, type ProductMeasures } from "@/lib/product-measures";
import { parseCurrency } from "@/lib/money";
import {
  clearPaymentIdempotencyKey,
  fetchPaymentJson,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { composePhone, isValidContactPhone, splitPhone } from "@/lib/phone";
import { colorHex } from "@/lib/product-options";
import type { ShopHoursFields } from "@/lib/shop-hours";
import { useAppConfig } from "@/lib/use-app-config";
import { useProductDwell } from "@/lib/use-product-dwell";
import { cn, formatMoney } from "@/lib/utils";
import { withLikeLock } from "@/lib/like-guard";
import { FavoriteHeart } from "@/components/motion/favorite-heart";
import { AddToCartButton } from "@/components/motion/add-to-cart-button";
import { ProductStats, ProductStockCard, ShopNovelties } from "@/components/product-insights";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import {
  Archive,
  CalendarClock,
  MapPin,
  MessageCircle,
  Pencil,
  Share2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePartnerAccount } from "@/lib/use-work-account";
import { findVariant, firstVariant, optionInStock, type VariantView } from "@/lib/variants/pick";
import { expiryLabel } from "@/lib/lots/lots";
import { optionsState, ProductOptionsPicker, type OptionGroupView } from "@/components/product-options-picker";

type Product = ProductMeasures & {
  id: string;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  promoTier?: string | null;
  title: string;
  description: string | null;
  priceCents: number;
  currency?: string;
  quantity: number;
  soldCount?: number;
  category: string;
  images: string[];
  imageMotions?: string[];

  /** Vidéo produit faite à partir des photos (recette jouée en direct). */

  montage?: unknown;
  colors: string[];
  sizes: string[];
  /** Caractéristiques selon la catégorie (marque, RAM…), déjà mises en texte. */
  attributeLines?: { key: string; label: string; text: string }[];
  /** Titre des tailles (« Pointure », « Dimension ») ; absent : « Taille ». */
  sizeLabel?: string | null;
  /** Prix et stock par couleur × taille ; vide : article sans variantes. */
  variants?: VariantView[];
  /** Accompagnements, suppléments… ; vide ou absent : rien à choisir. */
  optionGroups?: OptionGroupView[];
  /** Péremption (« AAAA-MM-JJ ») du prochain lot vendu, par variante ("" : article simple). */
  expiries?: Record<string, string>;
  location: string | null;
  status: string;
  likesCount: number;
  commentsCount: number;
  viewsCount?: number;
  likedByMe: boolean;
  favoritedByMe?: boolean;
  favoritesCount?: number;
  canDelete?: boolean;
  canManage?: boolean;
  /** Article de sa propre boutique : le serveur en refuse l'achat. */
  own?: boolean;
  creatorCommissionBps?: number;
  soundtrackStartMs?: number;
  soundtrack?: { id: string; audioUrl: string } | null;
  shop: {
    id: string;
    name: string;
    slug: string;
    logoUrl?: string | null;
    ownerUserId?: string | null;
    businessType?: { id: string; label: string } | null;
  } & ShopHoursFields;
};

function ProductInner() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { t } = useI18n();
  const appConfig = useAppConfig();
  const { data: session } = authClient.useSession();
  const partner = usePartnerAccount();
  usePageBack({ fallbackHref: "/" });
  const [product, setProduct] = useState<Product | null>(null);
  /** Échec du chargement de cette fiche : sans lui, la roue tournerait sans fin. */
  const [failure, setFailure] = useState<{ id: string; kind: ErrorKind } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState<"cart" | "buy" | null>(null);
  // La page reste en mémoire après la navigation : le bouton redevient actif au retour.
  useEffect(() => () => setLoading(null), []);
  const [manageBusy, setManageBusy] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const closeEditing = useDraftLevel(editing, () => setEditing(null));
  const [showTopUp, setShowTopUp] = useState(false);
  // Achat en cours ou recharge ouverte : ce qu'on écoutait s'arrête, puis reprend.
  useSilenceWhile(loading === "buy" || showTopUp);
  const [needed, setNeeded] = useState(0);
  const [balance, setBalance] = useState(0);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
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
  const [profilePhone, setProfilePhone] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(
    searchParams.get("comments") === "1",
  );
  const [cartHasItems, setCartHasItems] = useState(false);
  const [inCart, setInCart] = useState(false);
  /** Options choisies (identifiants) et instructions pour la boutique. */
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [buyerNote, setBuyerNote] = useState("");
  const { confirm, ConfirmDialog } = useConfirmDialog();
  useProductDwell(product?.id ?? id, Boolean(session && product));

  useEffect(() => {
    let cancelled = false;
    fetchJson<{ product?: Product; error?: string }>(`/api/products/${id}`, {
      cache: "no-store",
    })
      .then(({ res, data }) => {
        if (cancelled) return;
        if (!res.ok || !data?.product) {
          setProduct(null);
          setFailure({ id, kind: res.status === 404 ? "notFound" : "unknown" });
          return;
        }
        setFailure(null);
        setProduct(data.product);
        // Article à variantes : on propose la première en stock.
        const first = firstVariant(data.product.variants);
        setSelectedColor(first ? first.optionColor : (data.product.colors[0] ?? null));
        setSelectedSize(first ? first.optionSize : (data.product.sizes[0] ?? null));
      })
      .catch(() => {
        if (cancelled) return;
        setProduct(null);
        setFailure({ id, kind: networkKind() });
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  useEffect(() => {
    // Lien d'un promoteur (ShopCreator) : le serveur lui attribuera la vente.
    rememberCreatorVisit(id, searchParams.get("via"));
  }, [id, searchParams]);

  useEffect(() => {
    // Connecté depuis l'ouverture du lien : l'ouverture part maintenant.
    if (session) void flushCreatorVisits();
  }, [session]);

  useEffect(() => {
    if (!session) {
      setCartHasItems(false);
      setInCart(false);
      return;
    }
    fetchJson<{ items?: { productId?: string }[]; count?: number }>("/api/cart")
      .then(({ data }) => {
        const items = data?.items ?? [];
        setCartHasItems((data?.count ?? items.length) > 0);
        setInCart(items.some((item) => item.productId === id));
      })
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
  }, [session, id]);

  useEffect(() => {
    if (!session) return;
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
  }, [session]);

  async function onFavorite() {
    if (!product) return;
    if (!session) {
      router.push("/auth/login");
      return;
    }
    const ok = await toggleFavorite(product, (next) =>
      setProduct((prev) => (prev ? { ...prev, ...next } : prev)),
    );
    if (!ok) toast.error(t("feed.favFailed"));
  }

  async function toggleLike() {
    if (!product) return;
    if (!session) {
      router.push("/auth/login");
      return;
    }
    await withLikeLock(product.id, () => runToggleLike(product));
  }

  async function runToggleLike(product: Product) {
    const wasLiked = product.likedByMe;
    const snapshot = product;
    setProduct({
      ...product,
      likedByMe: !wasLiked,
      likesCount: Math.max(0, product.likesCount + (wasLiked ? -1 : 1)),
    });

    const method = wasLiked ? "DELETE" : "POST";
    const { res, data } = await fetchJson<{
      liked?: boolean;
      likesCount?: number;
      error?: string;
    }>(`/api/products/${product.id}/like`, { method });

    if (!res.ok) {
      setProduct(snapshot);
      toast.error(data?.error ?? "Impossible d'aimer");
      return;
    }

    setProduct((prev) =>
      prev
        ? {
            ...prev,
            likedByMe: Boolean(data?.liked),
            likesCount: data?.likesCount ?? prev.likesCount,
          }
        : prev,
    );
  }

  const isOwner = Boolean(product?.canManage);
  // Variante choisie : son prix et son stock remplacent ceux de l'article.
  const hasVariants = Boolean(product?.variants?.length);
  const picked = findVariant(product?.variants, selectedColor, selectedSize);
  const shownPrice = picked?.priceCents ?? product?.priceCents ?? 0;
  const shownCompareAt = picked ? picked.compareAtCents : product?.compareAtCents;
  const remaining = hasVariants ? (picked?.quantity ?? 0) : (product?.quantity ?? 0);
  const variantMissing = hasVariants && remaining <= 0;
  // Suivi par lot : date de péremption de l'unité qui sera remise.
  const expiry = expiryLabel(product?.expiries?.[hasVariants ? (picked?.variantKey ?? "-") : ""]);
  // Options : le supplément s'ajoute au prix ; un choix obligatoire manquant bloque l'achat.
  const options = optionsState(product?.optionGroups, optionIds);
  const unitPrice = shownPrice + options.optionsCents;
  const unitCompareAt =
    shownCompareAt != null && options.optionsCents ? shownCompareAt + options.optionsCents : shownCompareAt;
  const optionsMissing = Boolean(product?.optionGroups?.length && options.problem);

  async function setStatus(status: "ACTIVE" | "HIDDEN") {
    if (!product) return;
    setManageBusy(true);
    const { res, data } = await fetchJson<{
      product?: Product;
      error?: string;
    }>(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setManageBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? t("product.unavailable"));
      return;
    }
    toast.success(
      status === "HIDDEN" ? t("product.archived") : t("product.republished"),
    );
    if (data?.product) {
      setProduct((prev) =>
        prev ? { ...prev, ...data.product, shop: prev.shop } : prev,
      );
    } else {
      setProduct((prev) => (prev ? { ...prev, status } : prev));
    }
  }

  async function removeProduct() {
    if (!product) return;
    if (!product.canDelete) {
      toast.error(t("product.deleteBlocked"));
      return;
    }
    const ok = await confirm({
      title: t("product.delete"),
      description: t("product.deleteConfirm"),
      confirmLabel: t("product.delete"),
    });
    if (!ok) return;
    setManageBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/products/${product.id}`,
      { method: "DELETE" },
    );
    setManageBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? t("product.unavailable"));
      return;
    }
    toast.success(t("product.deleted"));
    router.replace(`/shop/${product.shop.slug}`);
  }

  async function saveEdit() {
    if (!editing) return;
    if (editing.images.length === 0) {
      toast.error("Ajoutez au moins une image ou une vidéo");
      return;
    }
    const invalid = measuresError(editing);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    setManageBusy(true);
    const { res, data } = await fetchJson<{
      product?: Product;
      error?: string;
    }>(`/api/products/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: editing.title,
        description: editing.description,
        // Article à variantes : prix, stock et monnaie se règlent dans l'application.
        ...(editing.variants?.length
          ? {}
          : {
              priceCents: editing.priceCents,
              currency: editing.currency,
              quantity: editing.quantity,
            }),
        category: editing.category,
        images: editing.images,
        location: editing.location,
        ...pickMeasures(editing),
        status: editing.status,
      }),
    });
    setManageBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? t("product.unavailable"));
      return;
    }
    toast.success(t("product.updated"));
    setEditing(null);
    const { data: fresh } = await fetchJson<{ product?: Product }>(
      `/api/products/${id}`,
      { cache: "no-store" },
    );
    setProduct((prev) => {
      if (!prev) return prev;
      const next = fresh?.product ?? data?.product;
      if (!next) return { ...editing, shop: prev.shop };
      return {
        ...prev,
        ...next,
        shop: {
          ...prev.shop,
          ...next.shop,
          ownerUserId: prev.shop.ownerUserId,
        },
        canDelete: next.canDelete ?? prev.canDelete,
        likesCount: next.likesCount ?? prev.likesCount,
        likedByMe: next.likedByMe ?? prev.likedByMe,
      };
    });
    router.refresh();
  }

  /** Renvoie `true` seulement si le serveur a accepté (coche « Ajouté »). */
  async function addToCart(): Promise<boolean> {
    if (!session) {
      toast.error(t("buy.loginTitle"));
      return false;
    }
    const { res, data: json } = await fetchJson<{
      error?: string;
      count?: number;
    }>("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: id,
        optionColor: selectedColor,
        optionSize: selectedSize,
        optionIds,
        buyerNote: buyerNote.trim() || null,
      }),
    });
    if (!res.ok) {
      toast.error(json?.error ?? "Impossible d'ajouter au panier");
      return false;
    }
    notifyCartUpdated(json?.count);
    setInCart(true);
    // Comme l'app : on reste sur le produit, le panier est à un clic.
    toast.success("Ajouté au panier", {
      id: "cart-added",
      action: { label: t("buy.goCart"), onClick: () => router.push("/cart") },
    });
    return true;
  }

  async function buyNow() {
    if (!session) {
      toast.error(t("buy.loginTitle"));
      return;
    }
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
    setLoading("buy");
    const intent = `order:${id}`;
    const idempotencyKey = paymentIdempotencyKey(intent);
    let res: Response;
    let json: {
      error?: string;
      needed?: number;
      balance?: number;
      order?: {
        id: string;
        handoverId?: string | null;
        handover?: { id: string } | null;
      };
    };
    try {
      // Lien de promoteur ouvert avant la connexion : enregistré avant de payer.
      await flushCreatorVisits();
      const paid = await fetchPaymentJson<typeof json>("/api/orders", {
        method: "POST",
        idempotencyKey,
        replayScope: "ORDER",
        pin: {
          title: "Payer ma commande",
          amounts: [
            {
              currency: product?.currency ?? "USD",
              cents:
                unitPrice +
                (fulfillment.fulfillmentType === "DELIVERY" ? fulfillment.shippingCents : 0),
            },
          ],
        },
        body: JSON.stringify({
          productId: id,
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
          optionColor: selectedColor,
          optionSize: selectedSize,
          ...(optionIds.length ? { optionIds } : {}),
          ...(buyerNote.trim() ? { buyerNote: buyerNote.trim() } : {}),
          idempotencyKey,
        }),
      });
      res = paid.res;
      json = paid.data;
    } catch (error) {
      setLoading(null);
      toast.error(
        error instanceof Error
          ? error.message
          : "Connexion interrompue — vérifiez vos commandes",
      );
      return;
    }
    // Payé : le bouton reste occupé jusqu'à l'ouverture de la commande (pas de second achat).
    if (!res.ok) setLoading(null);

    if (res.status === 402) {
      toast.error(json?.error ?? t("product.insufficientTitle"));
      setNeeded(
        json?.needed ?? unitPrice + fulfillment.shippingCents,
      );
      setBalance(json?.balance ?? 0);
      setShowTopUp(true);
      return;
    }
    if (!res.ok) {
      toast.error(json?.error ?? "Achat impossible");
      return;
    }
    clearPaymentIdempotencyKey(intent);
    notifyWalletUpdated();
    const handoverId = json?.order?.handover?.id ?? json?.order?.handoverId;
    // Comme l'app : un message, puis la commande s'ouvre aussitôt.
    toast.success(
      fulfillment.fulfillmentType === "PICKUP"
        ? "Payé — présente le QR au Business"
        : fulfillment.trips?.length
          ? "Payé — le Business va peser ton colis"
          : "Payé — suis le colis et le QR de remise",
    );
    router.push(
      handoverId
        ? `/orders/ticket/${handoverId}`
        : json?.order?.id
          ? `/orders/${json.order.id}`
          : "/orders",
    );
  }

  if (!product) {
    if (failure?.id !== id) return <PageLoader />;
    return (
      <div className="px-5 py-16 text-center">
        <p className="font-heading text-lg font-bold">{errorText(failure.kind)}</p>
        {failure.kind === "notFound" ? (
          <Link href="/" className="mt-4 inline-block text-sm text-primary">
            {t("shop.backToFeed")}
          </Link>
        ) : (
          <Button
            className="mt-4"
            onClick={() => {
              setFailure(null);
              setAttempt((n) => n + 1);
            }}
          >
            {errorScreenText().retry}
          </Button>
        )}
      </div>
    );
  }
  const measures = formatMeasures(product);

  return (
    <div className="pb-14 pt-2">
      <div className="mx-auto w-full max-w-3xl space-y-4 px-3 sm:px-4">
        <div className="rounded-2xl border border-border/80 bg-gradient-to-b from-surface to-surface/90 p-3 shadow-[0_8px_22px_rgba(0,0,0,0.2)] backdrop-blur">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-heading text-lg font-extrabold sm:text-xl">
                {product.title}
              </h1>
              <ProductPriceTag
                className="mt-1"
                size="lg"
                priceCents={unitPrice}
                currency={product.currency}
                compareAtCents={unitCompareAt}
                promoPercent={product.promoPercent}
              />
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3.5 shrink-0" />
                  {product.location}
                </span>
                <span>·</span>
                <span>{product.category}</span>
              </div>
              <ShopBrand
                name={product.shop.name}
                slug={product.shop.slug}
                logoUrl={product.shop.logoUrl}
                className="mt-2"
                avatarClassName="size-5 ring-1 ring-border"
                nameClassName="text-[12px] font-semibold text-muted-foreground hover:text-primary"
              />
              <ShopHoursNotice hours={product.shop} className="mt-1" />
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleLike}
                className={cn(
                  "grid size-8 cursor-pointer place-items-center rounded-full border transition hover:scale-105 active:scale-95",
                  product.likedByMe
                    ? "border-destructive/40 bg-destructive/15"
                    : "border-border bg-muted/40",
                )}
                aria-label={t("product.likeAria")}
                aria-pressed={product.likedByMe}
              >
                <FavoriteHeart
                  liked={product.likedByMe}
                  className="size-3.5"
                  filledClassName="fill-destructive text-destructive"
                />
              </button>
              <button
                type="button"
                onClick={() => void onFavorite()}
                className={cn(
                  "grid size-8 cursor-pointer place-items-center rounded-full border transition hover:scale-105 active:scale-95",
                  product.favoritedByMe
                    ? "border-[#E0A800]/50 bg-[#FFD600]/15"
                    : "border-border bg-muted/40",
                  partner && "hidden",
                )}
                aria-label={t(product.favoritedByMe ? "feed.favRemove" : "feed.favAdd")}
                aria-pressed={Boolean(product.favoritedByMe)}
              >
                <FavoriteHeart
                  kind="favorite"
                  liked={Boolean(product.favoritedByMe)}
                  className="size-3.5"
                  filledClassName="fill-[#E0A800] text-[#E0A800] dark:fill-[#FFD600] dark:text-[#FFD600]"
                />
              </button>
              <ShareMenu
                title={product.title}
                productId={product.id}
                text={`${product.title} — ${formatMoney(product.priceCents, product.currency)} ${t("product.onShipShop")}`}
                url={`${typeof window !== "undefined" ? window.location.origin : ""}/product/${product.id}`}
                triggerClassName="grid size-8 place-items-center rounded-full border border-border bg-muted/40 transition hover:scale-105 hover:bg-muted active:scale-95"
              >
                <Share2 className="size-3.5" />
              </ShareMenu>
              <button
                type="button"
                onClick={() => setCommentsOpen(true)}
                className="grid size-8 cursor-pointer place-items-center rounded-full border border-border bg-muted/40 transition hover:scale-105 active:scale-95"
                aria-label={t("product.commentAria")}
              >
                <MessageCircle className="size-3.5" />
              </button>
              {!isOwner ? (
                <ReportButton targetType="PRODUCT" targetId={product.id} />
              ) : null}
            </div>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_10px_32px_rgba(0,0,0,0.35)] ring-1 ring-white/5">
          <ProductImageCarousel
            key={product.images.join("|")}
            images={product.images}
            eager
            fit="contain"
            className="aspect-[4/5] w-full max-h-[min(78dvh,720px)] bg-[#0E0E14]"
            intervalMs={2800}
            hasSoundtrack={Boolean(soundOf(product))}
            clipMs={soundOf(product) ? appConfig.clipMs : undefined}
            motions={product.imageMotions}

            montage={product.montage}

            montageLogoUrl={product.shop.logoUrl ?? null}
            onDoubleLike={() => {
              if (!product.likedByMe) void toggleLike();
            }}
          />
          {zoomablePhotoUrls(product.images).length > 0 ? (
            // Photos entières ; une vidéo, elle, remplit la carte (sans zoom).
            <p className="pointer-events-none absolute top-3 left-3 z-20 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-bold text-white">
              Contain · proportions gardées
            </p>
          ) : null}
          <ProductImageZoom
            images={product.images}
            alt={product.title}
            trigger="button"
            className="absolute top-3 right-3 z-20"
            hint={t("buy.zoomHint")}
            openLabel={t("buy.zoomOpen")}
            closeLabel={t("buy.zoomClose")}
            sold={product.soldCount ?? 0}
            remaining={remaining}
            taking={1}
          />
          {soundOf(product) ? (
            <FeedSoundtrackPlayer
              audioUrl={soundOf(product)!}
              startMs={product.soundtrackStartMs}
              sound={DEFAULT_VIDEO_SOUND}
              active
            />
          ) : null}
        </div>

        <SoundCredit soundtrackId={product.soundtrack?.id} />

        <ProductStats
          views={product.viewsCount ?? 0}
          likes={product.likesCount}
          liked={product.likedByMe}
          comments={product.commentsCount ?? 0}
          sold={product.soldCount ?? 0}
          onLike={() => void toggleLike()}
          onComments={() => setCommentsOpen(true)}
        />

        <ProductStockCard
          remaining={remaining}
          sold={product.soldCount ?? 0}
          active={product.status === "ACTIVE"}
        />

        <div className="flex flex-wrap items-center gap-2 text-[11px] sm:text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-trust/30 bg-trust/10 px-3 py-1 text-trust">
            <ShieldCheck className="size-3.5" />
            {t("product.payFromWallet")}
          </span>
        </div>

        {isOwner && (
          <div className="rounded-2xl border border-border bg-surface p-3">
            <p className="mb-2 text-[11px] font-semibold text-muted-foreground">
              {t("product.manageOwn")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                className="gap-1"
                disabled={manageBusy}
                onClick={() => setEditing({ ...product })}
              >
                <Pencil className="size-3" />
                {t("product.edit")}
              </Button>
              {product.status === "ACTIVE" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1"
                  disabled={manageBusy}
                  onClick={() => setStatus("HIDDEN")}
                >
                  <Archive className="size-3" />
                  {t("product.archive")}
                </Button>
              )}
              {(product.status === "HIDDEN" || product.status === "DRAFT") && (
                <Button
                  size="sm"
                  className="gap-1"
                  disabled={manageBusy}
                  onClick={() => setStatus("ACTIVE")}
                >
                  {t("product.republish")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className={cn(
                  "gap-1",
                  product.canDelete
                    ? "border-destructive/40 text-destructive"
                    : "opacity-50",
                )}
                disabled={manageBusy || !product.canDelete}
                onClick={removeProduct}
              >
                <Trash2 className="size-3" />
                {t("product.delete")}
              </Button>
            </div>
          </div>
        )}

        {(product.colors.length > 0 || product.sizes.length > 0) && (
          <section className="rounded-2xl border border-border bg-surface p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Options disponibles
            </p>
            {product.colors.length > 0 && (
              <div className="mb-4">
                <p className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t("product.color")}
                  {selectedColor ? ` · ${selectedColor}` : ""}
                </p>
                <div className="h-scroll gap-2">
                  {product.colors.map((c) => {
                    const soldOut = !optionInStock(product.variants, c, null);
                    return (
                    <button
                      key={c}
                      type="button"
                      title={soldOut ? `${c} · épuisé` : c}
                      aria-label={soldOut ? `${c}, épuisé` : c}
                      aria-pressed={selectedColor === c}
                      disabled={soldOut}
                      onClick={() => {
                        setSelectedColor(c);
                        // Taille épuisée dans cette couleur : la première encore en stock.
                        if (hasVariants && !optionInStock(product.variants, c, selectedSize)) {
                          const size = product.sizes.find((s) => optionInStock(product.variants, c, s));
                          if (size) setSelectedSize(size);
                        }
                      }}
                      className={cn(
                        "size-8 shrink-0 cursor-pointer rounded-full border-2 transition disabled:cursor-not-allowed disabled:opacity-30",
                        selectedColor === c
                          ? "border-primary scale-110"
                          : "border-white/20",
                      )}
                      style={{ backgroundColor: colorHex(c) }}
                    />
                    );
                  })}
                </div>
              </div>
            )}

            {product.sizes.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-muted-foreground">
                  {product.sizeLabel || t("product.size")}
                  {selectedSize ? ` · ${selectedSize}` : ""}
                </p>
                <div className="h-scroll gap-2">
                  {product.sizes.map((s) => {
                    // Épuisée dans la couleur choisie (ou dans toutes).
                    const soldOut = !optionInStock(product.variants, selectedColor, s);
                    return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={selectedSize === s}
                      aria-label={soldOut ? `${s}, épuisé` : s}
                      disabled={soldOut}
                      onClick={() => setSelectedSize(s)}
                      className={cn(
                        "min-w-10 shrink-0 cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through",
                        selectedSize === s
                          ? "border-primary bg-primary text-white"
                          : "border-border bg-surface-2",
                      )}
                    >
                      {s}
                    </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {product.status === "ACTIVE" && !product.own && product.optionGroups?.length ? (
          <ProductOptionsPicker
            groups={product.optionGroups}
            value={optionIds}
            onChange={setOptionIds}
            note={buyerNote}
            onNoteChange={setBuyerNote}
            currency={product.currency ?? "USD"}
          />
        ) : null}

        {expiry && remaining > 0 ? (
          <p className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm">
            <CalendarClock aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              Péremption : <span className="font-semibold">{expiry}</span>
            </span>
          </p>
        ) : null}

        {product.attributeLines?.length ? (
          <section className="rounded-2xl border border-border bg-surface p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Caractéristiques
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              {product.attributeLines.map((line) => (
                <div key={line.key} className="contents">
                  <dt className="text-muted-foreground">{line.label}</dt>
                  <dd className="min-w-0 break-words font-medium">{line.text}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {measures ? (
          <section className="rounded-2xl border border-border bg-surface p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Poids et dimensions
            </p>
            <p className="text-sm">{measures}</p>
          </section>
        ) : null}

        {/* Vidéo longue de l'article (prête et servie) */}
        <ProductLongVideoSection productId={product.id} />
        {isOwner ? <LongVideoCard productId={product.id} /> : null}

        {product.description ? (
          <section className="rounded-2xl border border-border bg-surface p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Description
            </p>
            <p className="text-sm leading-relaxed text-white/90">
              {product.description}
            </p>
          </section>
        ) : null}

        {product.status !== "ACTIVE" ? (
          <Button disabled className="h-12 w-full">
            {product.status === "SOLD"
              ? t("product.sold")
              : t("product.unavailable")}
          </Button>
        ) : (
          <section className="rounded-2xl border border-border bg-surface p-3 shadow-[0_8px_24px_rgba(0,0,0,0.2)]">
            <div className="space-y-3">
              {!session ? (
                <AuthInline />
              ) : partner ? null : product.own ? (
                <p className="rounded-xl bg-surface-2 px-3 py-3 text-center text-sm text-muted-foreground">
                  {t("buy.ownItem")}
                </p>
              ) : (
                <>
                  {isOwner ? (
                    <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                      {t("buy.managedItem")}
                    </p>
                  ) : null}
                  <FulfillmentForm
                    compact
                    parcels={[{ shopId: product.shop.id, items: [{ productId: product.id, quantity: 1 }] }]}
                    productCents={unitPrice}
                    currency={product.currency}
                    defaultPhone={profilePhone}
                    value={fulfillment}
                    onChange={setFulfillment}
                  />
                  {variantMissing ? (
                    <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                      Cette variante est épuisée : choisis une autre couleur ou taille.
                    </p>
                  ) : optionsMissing ? (
                    <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                      {options.problem}
                    </p>
                  ) : null}
                  <Button
                    onClick={buyNow}
                    disabled={loading !== null || variantMissing || optionsMissing}
                    className="h-12 w-full cursor-pointer text-base font-bold"
                  >
                    {loading === "buy"
                      ? t("product.processing")
                      : t("buy.payPhone")}
                  </Button>
                  {cartHasItems ? (
                    <p className="text-center text-[11px] text-muted-foreground">
                      {t("buy.payUseCart")}
                    </p>
                  ) : null}
                  <AddToCartButton
                    onAdd={addToCart}
                    disabled={loading !== null || variantMissing || optionsMissing}
                    className="h-11 w-full cursor-pointer text-sm font-semibold"
                    label={inCart ? `${t("product.addToCart")} +1` : t("product.addToCart")}
                    busyLabel={t("product.adding")}
                    addedLabel={t("product.added")}
                  />
                </>
              )}
              <Button
                onClick={() => setCommentsOpen(true)}
                variant="outline"
                className="h-11 w-full cursor-pointer gap-2 text-sm font-semibold"
              >
                <MessageCircle className="size-4" />
                {t("feed.commentsTitle")}
              </Button>
            </div>
          </section>
        )}

        {/* Outils de vente (promo, ShipBoost, ShipCreator) : après l'achat, pas au milieu de la fiche. */}
        {isOwner ? (
          <div className="rounded-2xl border border-border bg-surface p-3">
            <ProductCommerceTools
              productId={product.id}
              creatorCommissionBps={product.creatorCommissionBps ?? 0}
              canManage
              canClaimCreator={false}
              priceCents={product.priceCents}
              currency={product.currency}
              compareAtCents={product.compareAtCents}
              promoPercent={product.promoPercent}
            />
          </div>
        ) : !partner && (product.creatorCommissionBps ?? 0) > 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-3">
            <ProductCommerceTools
              productId={product.id}
              creatorCommissionBps={product.creatorCommissionBps ?? 0}
              canManage={false}
              canClaimCreator={Boolean(session)}
            />
          </div>
        ) : null}

        {product.shop?.id && product.shop.slug ? (
          <ShopNovelties
            shopId={product.shop.id}
            shopSlug={product.shop.slug}
            currentId={product.id}
            kind={product.shop.businessType}
          />
        ) : null}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-4">
            <h2 className="mb-3 font-heading text-lg font-bold">
              {t("product.editTitle")}
            </h2>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Titre</Label>
                <Input
                  value={editing.title}
                  onChange={(e) =>
                    setEditing({ ...editing, title: e.target.value })
                  }
                  className="bg-surface-2"
                />
              </div>
              {editing.variants?.length ? (
                <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted-foreground">
                  Prix, stock et monnaie se règlent variante par variante dans l’application Kwetu Shop.
                </p>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label>Monnaie</Label>
                    <CurrencyPicker
                      value={parseCurrency(editing.currency)}
                      onChange={async (next) => {
                        const prev = parseCurrency(editing.currency);
                        if (next === prev) return;
                        if (
                          editing.priceCents > 0 &&
                          !(await confirm({
                            title: "Changer la monnaie ?",
                            description:
                              "Changer de monnaie vide le prix. Continuer ?",
                          }))
                        ) {
                          return;
                        }
                        setEditing({
                          ...editing,
                          currency: next,
                          priceCents: 0,
                        });
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label>Prix ({editing.currency ?? "USD"})</Label>
                      <Input
                        type="number"
                        value={
                          editing.priceCents
                            ? (editing.priceCents / 100).toString()
                            : ""
                        }
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            priceCents: Math.round(
                              parseFloat(e.target.value || "0") * 100,
                            ),
                          })
                        }
                        className="bg-surface-2"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Stock</Label>
                      <Input
                        type="number"
                        min={0}
                        value={editing.quantity}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            quantity: parseInt(e.target.value || "0", 10) || 0,
                          })
                        }
                        className="bg-surface-2"
                      />
                    </div>
                  </div>
                </>
              )}
              <ProductMeasuresFields
                value={editing}
                onChange={(changed) => setEditing({ ...editing, ...changed })}
              />
              <div className="space-y-1">
                <Label>Statut</Label>
                <select
                  value={editing.status}
                  onChange={(e) =>
                    setEditing({ ...editing, status: e.target.value })
                  }
                  className="h-10 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm"
                >
                  <option value="DRAFT">Brouillon</option>
                  <option value="ACTIVE">Publié</option>
                  <option value="HIDDEN">Archivé</option>
                  <option value="SOLD">Épuisé</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>Description</Label>
                <Textarea
                  value={editing.description ?? ""}
                  onChange={(e) =>
                    setEditing({ ...editing, description: e.target.value })
                  }
                  className="min-h-20 bg-surface-2"
                />
              </div>
              <div className="space-y-1">
                <Label>Médias</Label>
                <MediaUploader
                  urls={editing.images}
                  category={editing.category}
                  onChange={(images) => setEditing({ ...editing, images })}
                />
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={closeEditing}
              >
                {t("product.cancel")}
              </Button>
              <Button
                className="flex-[2]"
                disabled={manageBusy}
                onClick={saveEdit}
              >
                {manageBusy ? "…" : t("product.save")}
              </Button>
            </div>
          </div>
        </div>
      )}

      <ProductCommentsSheet
        productId={product.id}
        open={commentsOpen}
        onOpenChange={setCommentsOpen}
        onCountChange={(_id, count) =>
          setProduct((prev) =>
            prev ? { ...prev, commentsCount: count } : prev,
          )
        }
      />

      <InsufficientFundsSheet
        open={showTopUp}
        onOpenChange={setShowTopUp}
        neededCents={needed}
        balanceCents={balance}
        currency={product.currency}
        onFunded={() => {
          setShowTopUp(false);
          void buyNow();
        }}
      />
      <ConfirmDialog />
    </div>
  );
}

export default function ProductPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ProductInner />
    </Suspense>
  );
}
