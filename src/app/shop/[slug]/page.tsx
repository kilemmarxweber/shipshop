"use client";

import { usePageBack } from "@/components/back-nav-context";
import { BuyProductSheet } from "@/components/buy-product-sheet";
import { FeedBuyCard } from "@/components/feed-buy-card";
import { matchOpenLive } from "@/components/feed-live-badge";
import { FeedSoundtrackPlayer } from "@/components/feed-soundtrack-player";
import { soundOf } from "@/lib/video-mix/client";
import { FollowShopButton } from "@/components/follow-shop-button";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { PageLoader } from "@/components/page-loader";
import { ShopLoadingText } from "@/components/shop-loading";
import { ProductGridSkeleton, Skeleton } from "@/components/motion/skeleton";
import { ProductCommentsSheet } from "@/components/product-comments-sheet";
import { ProductImageCarousel } from "@/components/product-image-carousel";
import { ReportButton } from "@/components/report-button";
import { ShareMenu } from "@/components/share-menu";
import { ShopBrand, ShopLiveAvatar } from "@/components/shop-brand";
import { ShopHoursNotice } from "@/components/shop-hours-notice";
import { ShopQrButton } from "@/components/shop-qr-dialog";
import { ShopSocialLinks } from "@/components/shop-social-links";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import {
    DEFAULT_VIDEO_SOUND,
    VideoSoundButton,
    productHasVideo,
    type VideoSoundState,
} from "@/components/video-sound-button";
import { useFeedOrientation } from "@/hooks/use-feed-orientation";
import { authClient } from "@/lib/auth-client";
import { trustWords, type ShopKind, thisShop } from "@/lib/business/shop-words";
import { CATEGORIES } from "@/lib/categories";
import { uploadCompressedMedia } from "@/lib/compress-media";
import {
    requestFeedAudioFocus,
    resetFeedAudioFocus,
    unpinFeedAudio,
    useFeedAudioFocus,
    useResumeFeedSoundWhenVisible,
} from "@/lib/feed-audio-focus";
import { applyExclusiveVideoSound } from "@/lib/feed-video-sound";
import { toggleFavorite, type FavoriteState } from "@/lib/favorite-client";
import { fetchJson } from "@/lib/fetch-json";
import { compactCount } from "@/lib/growth/challenge-look";
import { useOpenLives } from "@/lib/growth/use-open-lives";
import { colorHex } from "@/lib/product-options";
import type { ShopHoursFields } from "@/lib/shop-hours";
import { disableFeedSound, enableFeedSound } from "@/lib/try-play-media";
import { useAppConfig } from "@/lib/use-app-config";
import { cn, formatMoney } from "@/lib/utils";
import { withLikeLock } from "@/lib/like-guard";
import { FavoriteHeart } from "@/components/motion/favorite-heart";
import { VerifiedShopHero } from "@/components/verified-shop-hero";
import { shopTrust, UNVERIFIED_COLORS, VERIFIED_COLORS } from "@/lib/shop-trust";
import {
    AlertCircle,
    Archive,
    BadgeCheck,
    Link2,
    MapPin,
    MessageCircle,
    PackagePlus,
    Pencil,
    Phone,
    Search,
    Share2,
    Store,
    Trash2,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { usePartnerAccount } from "@/lib/use-work-account";
import { copyText } from "@/lib/copy-text";

type ShopProfile = {
  businessType?: ShopKind | null;
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  lat: number;
  lng: number;
  createdAt: string;
  productsCount: number;
  categories: { id: string; count: number }[];
  addressHint: string | null;
  contactPhone: string | null;
  contactName: string | null;
  owner: {
    id: string;
    name: string;
    phone: string | null;
    image: string | null;
  } | null;
  followedByMe?: boolean;
  followersCount?: number;
  /** KYC du vendeur approuvé par Kwetu Shop. */
  verified?: boolean;
  canManage?: boolean;
  isActive?: boolean;
  tiktokUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  xUrl?: string | null;
} & ShopHoursFields;

type Product = {
  id: string;
  title: string;
  description: string | null;
  priceCents: number;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  currency?: string;
  quantity?: number;
  category: string;
  images: string[];
  imageMotions?: string[];

  /** Vidéo produit faite à partir des photos (recette jouée en direct). */

  montage?: unknown;
  colors: string[];
  sizes: string[];
  location: string | null;
  likesCount: number;
  commentsCount: number;
  likedByMe: boolean;
  favoritedByMe?: boolean;
  favoritesCount?: number;
  soldCount?: number;
  soundtrackStartMs?: number;
  soundtrack?: { id: string; title: string; audioUrl: string } | null;
  canDelete?: boolean;
  shop: {
    id: string;
    name: string;
    slug: string;
    ownerUserId?: string | null;
  };
};

function ShopInner() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { t, locale } = useI18n();
  const appConfig = useAppConfig();
  const { data: session } = authClient.useSession();
  const partner = usePartnerAccount();
  const openLives = useOpenLives();
  usePageBack({ fallbackHref: "/" });
  useFeedOrientation();
  const [shop, setShop] = useState<ShopProfile | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [trustCatalog, setTrustCatalog] = useState<Product[]>([]);
  const trust = useMemo(
    () => shopTrust(shop?.verified === true, trustCatalog),
    [shop?.verified, trustCatalog],
  );
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [showAddress, setShowAddress] = useState(false);
  const [manageBusyId, setManageBusyId] = useState<string | null>(null);
  const [soundById, setSoundById] = useState<Record<string, VideoSoundState>>(
    {},
  );
  const [commentProductId, setCommentProductId] = useState<string | null>(null);
  const [buyProduct, setBuyProduct] = useState<Product | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [shopAudioMuted, setShopAudioMuted] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const audioFocusId = useFeedAudioFocus();
  useResumeFeedSoundWhenVisible();
  const prevAudioFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!session?.user?.id || !slug) return;
    void fetch("/api/growth/activity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "shop_visit" }),
    });
  }, [session?.user?.id, slug]);

  useEffect(() => {
    // Entrée shop: repartir en non-mute local; sortie shop: couper tout le son.
    setShopAudioMuted(false);
    return () => {
      setShopAudioMuted(true);
      disableFeedSound();
      resetFeedAudioFocus();
      setSoundById({});
    };
  }, []);

  useEffect(() => {
    if (prevAudioFocus.current === audioFocusId) return;
    prevAudioFocus.current = audioFocusId;
    if (!audioFocusId) {
      setSoundById({});
      return;
    }
    setSoundById((prev) =>
      applyExclusiveVideoSound(prev, audioFocusId, {
        muted: false,
        volume: 1,
      }),
    );
  }, [audioFocusId]);

  const isOwnShop = Boolean(shop?.canManage);

  function mediaSound(id: string): VideoSoundState {
    const volume = soundById[id]?.volume ?? DEFAULT_VIDEO_SOUND.volume;
    const cardMuted = soundById[id]?.muted ?? false;
    return {
      volume,
      muted: shopAudioMuted || cardMuted || audioFocusId !== id,
    };
  }

  function soundFor(id: string): VideoSoundState {
    return mediaSound(id);
  }

  function activateSound(id: string) {
    setShopAudioMuted(false);
    enableFeedSound(false);
    if (!soundFor(id).muted) {
      requestFeedAudioFocus(id);
      return;
    }
    requestFeedAudioFocus(id);
    setSoundById((prev) =>
      applyExclusiveVideoSound(prev, id, {
        muted: false,
        volume: (prev[id] ?? DEFAULT_VIDEO_SOUND).volume,
      }),
    );
  }

  const shopUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/shop/${slug}`
      : `/shop/${slug}`;

  useEffect(() => {
    if (!slug) return;
    // Retour sur la page : le contenu est déjà là, on le rafraîchit sans l'effacer.
    if (loadedFor.current !== slug) setLoading(true);
    fetchJson<{ shop?: ShopProfile; error?: string }>(`/api/shops/${slug}`)
      .then(({ res, data }) => {
        if (!res.ok || !data?.shop) {
          setShop(null);
          return;
        }
        setShop(data.shop);
      })
      .finally(() => {
        loadedFor.current = slug;
        setLoading(false);
      });
  }, [slug]);

  useEffect(() => {
    if (!shop?.id) return;
    const params = new URLSearchParams({
      status: "ACTIVE",
      shopId: shop.id,
    });
    if (q.trim()) params.set("q", q.trim());
    if (category) params.set("category", category);
    const debounce = setTimeout(() => {
      fetchJson<{ products?: Product[] }>(`/api/products?${params}`)
        .then(({ data }) => {
          const list = data?.products ?? [];
          setProducts(list);
          // Étoiles calculées sur le catalogue complet, pas sur un filtre.
          if (!params.has("q") && !params.has("category")) setTrustCatalog(list);
        })
        .catch(() => setProducts([]));
    }, 200);
    return () => clearTimeout(debounce);
  }, [shop?.id, q, category]);

  useEffect(() => {
    if (loading || !shop) return;
    if (typeof window === "undefined") return;
    if (window.location.hash !== "#produits") return;
    const timer = window.setTimeout(() => {
      document
        .getElementById("produits")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [loading, shop, products.length]);

  const categoryChips = useMemo(() => {
    if (!shop) return [];
    const known = new Set<string>(CATEGORIES.map((c) => c.id));
    return shop.categories.map((c) => ({
      id: c.id,
      count: c.count,
      label: CATEGORIES.find((x) => x.id === c.id)
        ? t(`categories.${c.id}` as MessagePath)
        : c.id,
      gradient: CATEGORIES.find((x) => x.id === c.id)?.fill ?? "bg-[#636366]",
      known: known.has(c.id),
    }));
  }, [shop, t]);

  // Même objet tant que l'achat ne change pas : la feuille garde sa saisie.
  const buyTarget = useMemo(
    () =>
      buyProduct && shop
        ? {
            ...buyProduct,
            shop: {
              id: shop.id,
              name: shop.name,
              ownerUserId: shop.owner?.id,
              alwaysOpen: shop.alwaysOpen,
              hoursStart: shop.hoursStart,
              hoursEnd: shop.hoursEnd,
              workDays: shop.workDays,
            },
          }
        : null,
    [buyProduct, shop],
  );

  function applyFavorite(id: string, next: FavoriteState) {
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...next } : p)));
  }

  async function onFavorite(product: Product) {
    if (!session) {
      router.push("/auth/login");
      return;
    }
    const ok = await toggleFavorite(product, (next) => applyFavorite(product.id, next));
    if (!ok) toast.error(t("feed.favFailed"));
  }

  async function toggleLike(product: Product) {
    if (!session) {
      router.push("/auth/login");
      return;
    }
    await withLikeLock(product.id, async () => {
      const wasLiked = product.likedByMe;
      const setLike = (likedByMe: boolean, likesCount: number) =>
        setProducts((prev) =>
          prev.map((p) => (p.id === product.id ? { ...p, likedByMe, likesCount } : p)),
        );
      setLike(!wasLiked, Math.max(0, product.likesCount + (wasLiked ? -1 : 1)));
      // DELETE pour retirer : avant, un 2e clic renvoyait POST et le like restait.
      const { res, data } = await fetchJson<{ liked?: boolean; likesCount?: number }>(
        `/api/products/${product.id}/like`,
        { method: wasLiked ? "DELETE" : "POST" },
      );
      if (!res.ok) {
        setLike(wasLiked, product.likesCount);
        toast.error(t("feed.likeFailed"));
        return;
      }
      setLike(Boolean(data?.liked), data?.likesCount ?? product.likesCount + (wasLiked ? -1 : 1));
    });
  }

  async function archiveProduct(product: Product) {
    setManageBusyId(product.id);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/products/${product.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "HIDDEN" }),
      },
    );
    setManageBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? t("product.unavailable"));
      return;
    }
    toast.success(t("product.archived"));
    setProducts((prev) => prev.filter((p) => p.id !== product.id));
    setShop((prev) =>
      prev
        ? { ...prev, productsCount: Math.max(0, prev.productsCount - 1) }
        : prev,
    );
  }

  async function deleteProduct(product: Product) {
    const ok = await confirm({
      title: t("product.delete"),
      description: t("product.deleteConfirm"),
      confirmLabel: t("product.delete"),
    });
    if (!ok) return;
    setManageBusyId(product.id);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/products/${product.id}`,
      { method: "DELETE" },
    );
    setManageBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? t("product.deleteBlocked"));
      return;
    }
    toast.success(t("product.deleted"));
    setProducts((prev) => prev.filter((p) => p.id !== product.id));
    setShop((prev) =>
      prev
        ? { ...prev, productsCount: Math.max(0, prev.productsCount - 1) }
        : prev,
    );
  }

  async function messageSeller() {
    if (!session) {
      router.push("/auth/login");
      return;
    }
    if (!shop) return;
    const { res, data } = await fetchJson<{
      conversation?: { id: string };
      error?: string;
    }>("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopId: shop.id,
        message: `${t("shop.interestedIn")} ${shop.name}.`,
      }),
    });
    if (!res.ok || !data?.conversation) {
      toast.error(data?.error ?? t("shop.messageFailed"));
      return;
    }
    router.push(`/messages/${data.conversation.id}`);
  }

  async function uploadLogo(file: File) {
    if (!shop) return;
    setLogoBusy(true);
    try {
      const uploaded = await uploadCompressedMedia(file, "avatar");
      const { res, data } = await fetchJson<{
        shop?: { logoUrl: string | null };
        error?: string;
      }>(`/api/shops/${shop.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoUrl: uploaded.url }),
      });
      if (!res.ok) {
        toast.error(data?.error ?? t("media.moderationUnavailable"));
        return;
      }
      setShop((prev) =>
        prev ? { ...prev, logoUrl: data?.shop?.logoUrl ?? uploaded.url } : prev,
      );
      toast.success(t("shop.logoSaved"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("shop.logo"));
    } finally {
      setLogoBusy(false);
    }
  }

  function copyShopLink() {
    void copyText(shopUrl).then((ok) =>
      ok ? toast.success(t("shop.linkCopied")) : toast.error(t("common.copyImpossible")),
    );
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 pt-2" role="status">
        <p className="mb-2 text-center text-sm text-muted-foreground">
          <ShopLoadingText />
        </p>
        <Skeleton className="h-36 w-full rounded-3xl" />
        <div className="-mt-8 flex items-end gap-3 px-3">
          <Skeleton className="size-20 shrink-0 rounded-full ring-4 ring-background" />
          <div className="flex-1 space-y-2 pb-2">
            <Skeleton className="h-4 w-1/2 rounded-full" />
            <Skeleton className="h-3 w-1/3 rounded-full" />
          </div>
        </div>
        <ProductGridSkeleton count={6} className="mt-6" />
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="font-heading text-lg font-bold">{t("shop.notFound")}</p>
        <Link href="/" className="mt-4 inline-block text-sm text-primary">
          {t("shop.backToFeed")}
        </Link>
      </div>
    );
  }

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${shop.lat},${shop.lng}`;
  const refCode = shop.slug.toUpperCase().slice(0, 12);
  const shopLive = matchOpenLive(openLives, {
    ownerUserId: shop.owner?.id,
  });

  return (
    <div className="feed-reel-root flex h-auto min-h-0 flex-col overflow-visible">
      {/* En-tête boutique */}
      <VerifiedShopHero
        trust={trust}
        kind={shop.businessType}
        avatar={
          <>
          {shopLive && !isOwnShop ? (
            <Link href={`/live/${shopLive.id}`} className="shrink-0">
              <ShopLiveAvatar
                name={shop.name}
                logoUrl={shop.logoUrl}
                live
                className="size-20 text-2xl"
              />
            </Link>
          ) : (
            <label
              className={cn(
                "relative grid size-20 shrink-0 cursor-default place-items-center",
                isOwnShop && "cursor-pointer",
              )}
            >
              <ShopLiveAvatar
                name={shop.name}
                logoUrl={shop.logoUrl}
                live={Boolean(shopLive)}
                className="size-20 text-2xl"
              />
              {isOwnShop && (
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={logoBusy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void uploadLogo(file);
                  }}
                />
              )}
            </label>
          )}
          </>
        }
      />
      <header className="shrink-0 border-b border-border bg-background/95 px-4 pb-3 pt-3 backdrop-blur">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-heading text-lg font-bold">
              <a
                href="#produits"
                className="text-inherit no-underline"
                onClick={(event) => {
                  event.preventDefault();
                  document
                    .getElementById("produits")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                {shop.name}
              </a>
              {shop.verified ? (
                <BadgeCheck
                  className="ml-1 inline size-4.5 align-[-3px]"
                  style={{ color: VERIFIED_COLORS.green }}
                  aria-label={locale === "fr" ? trustWords(shop.businessType).verifiedShort : t("shop.verifiedShort")}
                />
              ) : (
                <AlertCircle
                  className="ml-1 inline size-4.5 align-[-3px]"
                  style={{ color: UNVERIFIED_COLORS.orange }}
                  aria-label={locale === "fr" ? trustWords(shop.businessType).unverifiedShort : t("shop.unverifiedShort")}
                />
              )}
            </h1>
            <p className="text-[11px] text-muted-foreground">
              @{shop.slug} · {t("shop.ref")} {refCode} · {shop.productsCount}{" "}
              {shop.productsCount > 1
                ? t("shop.productOther")
                : t("shop.productOne")}
              {typeof shop.followersCount === "number"
                ? ` · ${compactCount(shop.followersCount, locale)} ${
                    shop.followersCount > 1
                      ? t("shopExtra.followerOther")
                      : t("shopExtra.followerOne")
                  }`
                : ""}
            </p>
            {shop.description && (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                {shop.description}
              </p>
            )}
            <ShopHoursNotice hours={shop} className="mt-1.5" />
          </div>
        </div>

        {isOwnShop ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Link
              href={`/publish?shopId=${shop.id}`}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground"
            >
              <PackagePlus className="size-3.5" />
              Publier
            </Link>
            <Link
              href={`/shops/products?shopId=${shop.id}`}
              className="inline-flex h-8 items-center rounded-full border border-border px-3 text-xs font-semibold"
            >
              Produits
            </Link>
            <Link
              href={`/shops/orders`}
              className="inline-flex h-8 items-center rounded-full border border-border px-3 text-xs font-semibold"
            >
              Commandes
            </Link>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <FollowShopButton
            slug={shop.slug}
            followedByMe={Boolean(shop.followedByMe)}
            isOwnShop={isOwnShop}
            onChange={(followed) =>
              setShop((prev) =>
                prev
                  ? {
                      ...prev,
                      followedByMe: followed,
                      followersCount: Math.max(
                        0,
                        (prev.followersCount ?? 0) + (followed ? 1 : -1),
                      ),
                    }
                  : prev,
              )
            }
          />
          {shop.contactPhone ? (
            <a
              href={`tel:${shop.contactPhone}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 text-xs font-semibold text-foreground"
            >
              <Phone className="size-3.5 text-trust" />
              {shop.contactPhone}
            </a>
          ) : (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs text-muted-foreground">
              <Phone className="size-3.5" />
              {t("shop.contactUnpublished")}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-9 shrink-0 cursor-pointer"
            onClick={() => setShowAddress((v) => !v)}
            aria-label={t("shop.seeAddress")}
            title={t("shop.seeAddress")}
          >
            <MapPin className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-9 shrink-0 cursor-pointer"
            onClick={copyShopLink}
            aria-label={t("shop.copyLink")}
            title={t("shop.copyLink")}
          >
            <Link2 className="size-4" />
          </Button>
          <ShareMenu
            title={shop.name}
            text={`${t("shop.discoverShop")} ${shop.name} ${t("product.onShipShop")}`}
            url={shopUrl}
            triggerClassName="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-background"
          >
            <Share2 className="size-4" aria-hidden />
            <span className="sr-only">{t("shop.share")}</span>
          </ShareMenu>
          <ShopQrButton
            url={shopUrl}
            name={shop.name}
            verified={shop.verified === true}
            logoUrl={shop.logoUrl}
            description={shop.description}
            location={shop.addressHint}
            kind={shop.businessType}
          />
          <Button
            type="button"
            size="icon"
            className="size-9 shrink-0 cursor-pointer"
            onClick={messageSeller}
            aria-label={t("shop.message")}
            title={t("shop.message")}
          >
            <MessageCircle className="size-4" />
          </Button>
          {!isOwnShop ? (
            <ReportButton
              targetType="SHOP"
              targetId={shop.id}
              className="size-9 shrink-0 rounded-lg bg-background"
            />
          ) : null}
        </div>

        <ShopSocialLinks
          className="mt-3"
          socials={{
            contactPhone: shop.contactPhone,
            tiktokUrl: shop.tiktokUrl,
            facebookUrl: shop.facebookUrl,
            instagramUrl: shop.instagramUrl,
            xUrl: shop.xUrl,
          }}
        />

        {showAddress && (
          <div className="mt-3 rounded-2xl border border-border bg-surface p-3 text-sm">
            <p className="flex items-start gap-2 font-semibold">
              <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
              {shop.addressHint ?? "Adresse non publiée"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("shop.coordinates")} · {shop.lat.toFixed(5)},{" "}
              {shop.lng.toFixed(5)}
            </p>
            <a
              href={mapsUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex text-xs font-bold text-primary"
            >
              {t("shop.openInMaps")}
            </a>
          </div>
        )}

        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-border bg-surface-2 px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("shop.searchPlaceholder")}
            className="border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
        </div>

        {categoryChips.length > 0 && (
          <div className="h-scroll h-scroll-fade mt-3 gap-2">
            <button
              type="button"
              onClick={() => setCategory(null)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap",
                !category
                  ? "border-primary bg-primary text-white"
                  : "border-border bg-surface",
              )}
            >
              {t("shop.filterAll")} ({shop.productsCount})
            </button>
            {categoryChips.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  setCategory((prev) => (prev === c.id ? null : c.id))
                }
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap",
                  category === c.id
                    ? "border-primary bg-primary text-white"
                    : "border-border bg-surface",
                )}
              >
                {c.label} ({c.count})
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Feed type Pour toi */}
      {products.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <Store className="mb-3 size-10 text-muted-foreground" />
          <p className="font-heading font-bold">{t("shop.emptyTitle")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {q || category
              ? t("shop.emptyFilter")
              : locale === "fr"
                ? `${thisShop(shop.businessType).replace(/^c/, "C")} n’a pas encore d’annonces actives`
                : t("shop.emptyNone")}
          </p>
        </div>
      ) : (
        <div
          id="produits"
          className="feed-snap feed-product-list h-auto min-h-0 flex-none overflow-visible overscroll-y-auto"
          onScroll={() => unpinFeedAudio()}
        >
          {products.map((p) => {
            const live = matchOpenLive(openLives, {
              productId: p.id,
              ownerUserId: shop?.owner?.id ?? p.shop.ownerUserId,
            });
            return (
              <article
                key={p.id}
                data-audio-key={p.id}
                {...(!soundFor(p.id).muted
                  ? { "data-feed-sound-on": "1" }
                  : {})}
                className="feed-snap-item relative flex h-full min-h-full w-full shrink-0 flex-col justify-end overflow-hidden"
              >
                <ProductImageCarousel
                  images={p.images}
                  overlay
                  className="absolute inset-0"
                  muted={mediaSound(p.id).muted}
                  volume={mediaSound(p.id).volume}
                  hasSoundtrack={Boolean(soundOf(p))}
                  clipMs={soundOf(p) ? appConfig.clipMs : undefined}
                  motions={p.imageMotions}

                  montage={p.montage}

                  montageLogoUrl={shop?.logoUrl ?? null}
                  audioKey={
                    productHasVideo(p.images) || soundOf(p)
                      ? p.id
                      : undefined
                  }
                  onActivateSound={
                    productHasVideo(p.images) || soundOf(p)
                      ? () => activateSound(p.id)
                      : undefined
                  }
                  onDoubleLike={() => {
                    if (p.likedByMe) return;
                    void toggleLike(p);
                  }}
                />
                {soundOf(p) ? (
                  <FeedSoundtrackPlayer
                    audioUrl={soundOf(p)!}
                    startMs={p.soundtrackStartMs}
                    sound={mediaSound(p.id)}
                    active={audioFocusId === p.id}
                  />
                ) : null}

                <div className="absolute top-3 left-3 z-10 flex max-w-[70%] flex-col gap-1.5 sm:top-4 sm:left-4 sm:gap-2">
                  <span className="w-fit rounded-full border border-white/25 bg-black/45 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
                    {p.category}
                  </span>
                </div>

                <div className="feed-actions-rail absolute right-2.5 z-20 flex flex-col items-center gap-3.5 sm:right-3 sm:gap-4">
                  {isOwnShop && (
                    <>
                      <Link
                        href={`/product/${p.id}`}
                        className="grid cursor-pointer place-items-center"
                        title={t("product.edit")}
                        aria-label={t("product.edit")}
                      >
                        <span className="grid size-10 place-items-center rounded-full border border-white/15 bg-white/10 backdrop-blur transition hover:scale-105 active:scale-95">
                          <Pencil className="size-5 text-white" />
                        </span>
                      </Link>
                      <button
                        type="button"
                        disabled={manageBusyId === p.id}
                        onClick={() => archiveProduct(p)}
                        className="grid cursor-pointer place-items-center disabled:opacity-50"
                        title={t("product.archive")}
                        aria-label={t("product.archive")}
                      >
                        <span className="grid size-10 place-items-center rounded-full border border-white/15 bg-white/10 backdrop-blur transition hover:scale-105 active:scale-95">
                          <Archive className="size-5 text-white" />
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={manageBusyId === p.id}
                        onClick={() => deleteProduct(p)}
                        className="grid cursor-pointer place-items-center disabled:opacity-50"
                        title={t("product.delete")}
                        aria-label={t("product.delete")}
                      >
                        <span className="grid size-10 place-items-center rounded-full border border-destructive/40 bg-destructive/25 backdrop-blur transition hover:scale-105 active:scale-95">
                          <Trash2 className="size-5 text-white" />
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleLike(p)}
                    className="grid cursor-pointer place-items-center"
                    aria-label={
                      p.likesCount
                        ? `${t("feed.like")} (${p.likesCount})`
                        : t("feed.like")
                    }
                  >
                    <span
                      className={cn(
                        "grid size-10 place-items-center rounded-full border backdrop-blur transition hover:scale-105 active:scale-95",
                        p.likedByMe
                          ? "border-destructive/50 bg-destructive/25"
                          : "border-white/15 bg-white/10",
                      )}
                    >
                      <FavoriteHeart
                        liked={p.likedByMe}
                        className="size-5 text-white"
                        filledClassName="fill-destructive text-destructive"
                      />
                    </span>
                    <span className="mt-0.5 text-[10px] font-bold text-white drop-shadow">
                      {compactCount(p.likesCount || 0, locale)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCommentProductId(p.id)}
                    className="grid cursor-pointer place-items-center"
                    aria-label={t("feed.comments")}
                  >
                    <span className="grid size-10 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur transition hover:scale-105 active:scale-95">
                      <MessageCircle className="size-5 text-white" />
                    </span>
                    <span className="mt-0.5 text-[10px] font-bold text-white drop-shadow">
                      {compactCount(p.commentsCount || 0, locale)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onFavorite(p)}
                    aria-pressed={Boolean(p.favoritedByMe)}
                    className={cn(
                      "feed-rail-favorite grid cursor-pointer place-items-center",
                      // Partenaire de livraison : pas de favoris d'achat.
                      partner && "hidden",
                    )}
                    aria-label={t(p.favoritedByMe ? "feed.favRemove" : "feed.favAdd")}
                  >
                    <span
                      className={cn(
                        "grid size-10 place-items-center rounded-full border backdrop-blur transition hover:scale-105 active:scale-95",
                        p.favoritedByMe
                          ? "border-[#FFD600]/70 bg-black/45 text-[#FFD600]"
                          : "border-white/15 bg-white/10 text-white",
                      )}
                    >
                      <FavoriteHeart
                        kind="favorite"
                        liked={Boolean(p.favoritedByMe)}
                        className="size-5"
                      />
                    </span>
                    <span className="mt-0.5 text-[10px] font-bold text-white drop-shadow">
                      {compactCount(p.favoritesCount || 0, locale)}
                    </span>
                  </button>
                  <ShareMenu
                    title={p.title}
                    productId={p.id}
                    text={`${p.title} — ${formatMoney(p.priceCents, p.currency)}`}
                    url={`${typeof window !== "undefined" ? window.location.origin : ""}/product/${p.id}`}
                    align="end"
                    side="left"
                    triggerClassName="grid cursor-pointer place-items-center border-0 bg-transparent p-0 text-white"
                  >
                    <span
                      className="grid size-10 place-items-center rounded-full border border-white/15 bg-white/10 backdrop-blur transition hover:scale-105 active:scale-95"
                      aria-label={t("feed.share")}
                    >
                      <Share2 className="size-5" />
                    </span>
                  </ShareMenu>
                  <VideoSoundButton
                    images={p.images}
                    hasSoundtrack={Boolean(soundOf(p))}
                    sound={soundFor(p.id)}
                    onChange={(next) => {
                      if (next.muted) {
                        setShopAudioMuted(true);
                        disableFeedSound();
                        setSoundById((prev) =>
                          applyExclusiveVideoSound(prev, p.id, next),
                        );
                        return;
                      }
                      setShopAudioMuted(false);
                      enableFeedSound(false);
                      requestFeedAudioFocus(p.id);
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, p.id, next),
                      );
                    }}
                  />
                </div>

                <div className="feed-buy-pad relative z-10 mt-auto px-3 pt-3 pr-14 text-white sm:px-4 sm:pr-16">
                  {live ? (
                    <div className="mb-2">
                      <ShopBrand
                        name={shop.name}
                        slug={shop.slug}
                        logoUrl={shop.logoUrl}
                        liveId={live.id}
                        showAt={false}
                        className="min-w-0"
                        nameClassName="text-sm text-white underline-offset-2 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                  ) : null}
                  {(p.colors.length > 0 || p.sizes.length > 0) && (
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      {p.colors.slice(0, 5).map((c) => (
                        <span
                          key={c}
                          title={c}
                          className="size-4 rounded-full border border-white/30"
                          style={{ backgroundColor: colorHex(c) }}
                        />
                      ))}
                      {p.sizes.slice(0, 4).map((s) => (
                        <span
                          key={s}
                          className="rounded bg-black/40 px-1.5 py-0.5 text-[9px] font-semibold backdrop-blur"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                  {p.description && (
                    <p className="mb-2.5 line-clamp-2 text-xs text-white/85 sm:mb-3">
                      {p.description}
                    </p>
                  )}
                  <FeedBuyCard
                    product={p}
                    onBuy={() => setBuyProduct(p)}
                    buyLabel={t("buy.cta")}
                    reviewsLabel={t("feed.reviews")}
                    locale={locale}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
      <BuyProductSheet
        product={buyTarget}
        open={Boolean(buyProduct)}
        onOpenChange={(open) => {
          if (!open) setBuyProduct(null);
        }}
        onFavoriteChange={applyFavorite}
      />
      <ProductCommentsSheet
        productId={commentProductId}
        open={Boolean(commentProductId)}
        onOpenChange={(open) => {
          if (!open) setCommentProductId(null);
        }}
        onCountChange={(id, count) =>
          setProducts((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, commentsCount: count } : item,
            ),
          )
        }
      />
      <ConfirmDialog />
    </div>
  );
}

export default function ShopPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ShopInner />
    </Suspense>
  );
}
