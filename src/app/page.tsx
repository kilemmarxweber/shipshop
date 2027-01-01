"use client";

import { AuthInline } from "@/components/auth-inline";
import { BuyProductSheet } from "@/components/buy-product-sheet";
import { DwellArticle } from "@/components/dwell-article";
import { MyLivesChip } from "@/components/events/my-lives";
import { FeedBuyCard } from "@/components/feed-buy-card";
import { SponsoredMark } from "@/components/sponsored-mark";
import {
  FeedGoLiveCluster,
  matchOpenLive,
  startProductLive,
} from "@/components/feed-live-badge";
import {
  canShowFeedGoLive,
  useFeedGoLiveAccess,
} from "@/lib/growth/use-feed-go-live-access";
import {
    FeedLoadSentinel,
    FeedLoadTrigger,
} from "@/components/feed-load-trigger";
import { FeedSoundtrackPlayer } from "@/components/feed-soundtrack-player";
import { soundOf } from "@/lib/video-mix/client";
import { FollowShopButton } from "@/components/follow-shop-button";
import { ChallengesBoardCard } from "@/components/growth/challenges-board-card";
import { GrowthFeedFormats } from "@/components/growth/feed-formats";
import type { MessagePath } from "@/components/i18n-provider";
import { useI18n } from "@/components/i18n-provider";
import { LiveScrollTeaser } from "@/components/live/live-scroll-teaser";
import { PageLoader } from "@/components/page-loader";
import { ProductCommentsSheet } from "@/components/product-comments-sheet";
import { ProductImageCarousel } from "@/components/product-image-carousel";
import { ShareMenu } from "@/components/share-menu";
import { ShareArrowIcon } from "@/components/share-arrow-icon";
import { ShopBrand, ShopLiveAvatar } from "@/components/shop-brand";
import { ShopStoryViewer } from "@/components/shop-story-viewer";
import {
  NearbyShopsCard,
  useNearbyShops,
  type NearbyShop,
} from "@/components/nearby-shops-card";
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet";
import {
    DEFAULT_VIDEO_SOUND,
    productHasVideo,
    type VideoSoundState,
} from "@/components/video-sound-button";
import { WantedHomePane } from "@/components/wanted-home-pane";
import { useFeedOrientation } from "@/hooks/use-feed-orientation";
import { useFeedPageSnap } from "@/hooks/use-feed-page-snap";
import { useFeedRowPaging } from "@/hooks/use-feed-row-paging";
import { FeedTapZone } from "@/components/feed-tap-zone";
import {
    FEED_WARM_RADIUS,
    isFeedIndexWarm,
    useSnapActiveIndex,
} from "@/hooks/use-snap-active-index";
import { authClient } from "@/lib/auth-client";
import { getCurrentGeoCoords, reverseGeocode } from "@/lib/browser-geolocation";
import {
    getPinnedFeedAudioId,
    requestFeedAudioFocus,
    resetFeedAudioFocus,
    setFeedSnapAudioFocus,
    unpinFeedAudio,
    useFeedAudioFocus,
    useResumeFeedSoundWhenVisible,
} from "@/lib/feed-audio-focus";
import { warmFeedMediaBatch } from "@/lib/feed-media-pool";
import { applyExclusiveVideoSound } from "@/lib/feed-video-sound";
import { toggleFavorite, type FavoriteState } from "@/lib/favorite-client";
import { fetchJson } from "@/lib/fetch-json";
import { compactCount } from "@/lib/growth/challenge-look";
import { useGrowthSurface } from "@/lib/growth/use-growth-surface";
import {
  notifyOpenLivesChanged,
  useOpenLives,
} from "@/lib/growth/use-open-lives";
import { PUBLIC_PAGE_SIZE } from "@/lib/list-cursor";
import { isVideoUrl } from "@/lib/media";
import { resetAllPageMedia } from "@/lib/page-media-session";
import { colorHex } from "@/lib/product-options";
import {
    enableFeedSound,
    playFirstVisibleFeedSound,
} from "@/lib/try-play-media";
import { useAppConfig } from "@/lib/use-app-config";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { ScrollAdFeedSurface } from "@/lib/use-scroll-ad";
import { withLikeLock } from "@/lib/like-guard";
import { FavoriteHeart } from "@/components/motion/favorite-heart";
import { AnimatedCounter } from "@/components/motion/animated-counter";
import { useStoryShops } from "@/lib/shop-stories";
import { cn, formatMoney } from "@/lib/utils";
import { peekWantedNavigation } from "@/lib/wanted-list-events";
import { Gift, MessageCircle, Sparkles } from "lucide-react";
import Link from "next/link";
import { launchHearts } from "@/lib/like-hearts";
import { useTopBar } from "@/components/layout/app-shell";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Product = {
  id: string;
  /** ShipBoost : mis en avant dans le fil. */
  sponsored?: boolean;
  /** Jeton de placement ShipBoost (suivi des impressions visibles) */
  boost?: { token: string; minMs?: number; minRatioPct?: number } | null;
  title: string;
  description: string | null;
  priceCents: number;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  currency?: string;
  quantity?: number;
  soldCount?: number;
  category: string;
  images: string[];
  imageMotions?: string[];

  /** Vidéo produit faite à partir des photos (recette jouée en direct). */

  montage?: unknown;
  colors: string[];
  sizes: string[];
  location: string | null;
  likesCount: number;
  viewsCount?: number;
  commentsCount: number;
  sharesCount?: number;
  likedByMe: boolean;
  favoritedByMe?: boolean;
  favoritesCount?: number;
  soundtrackStartMs?: number;
  soundtrack?: { id: string; title: string; audioUrl: string } | null;
  shop: {
    id: string;
    name: string;
    slug: string;
    logoUrl?: string | null;
    ownerUserId?: string | null;
    followedByMe?: boolean;
    followersCount?: number;
    lat?: number | null;
    lng?: number | null;
  };
};

type FeedTab = "foryou" | "following" | "wanted";

/** Carte « Boutiques près de toi » : après le 5e produit, puis tous les 30. */
const NEARBY_FIRST = 5;
const NEARBY_EVERY = 30;

function resetHomeFeedScroll(snapEl?: HTMLElement | null) {
  if (typeof document === "undefined") return;
  document
    .querySelectorAll(".feed-snap, .app-main, .feed-wanted-scroll")
    .forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      node.scrollTop = 0;
      node.scrollLeft = 0;
    });
  const snap = snapEl ?? document.querySelector(".feed-snap.feed-product-list");
  if (snap instanceof HTMLElement) snap.scrollTop = 0;
}

function categoryLabel(t: (path: MessagePath) => string, id: string): string {
  const key = `categories.${id}` as MessagePath;
  const label = t(key);
  return label === key ? id : label;
}

export default function FeedPage() {
  const { t, locale } = useI18n();
  const appConfig = useAppConfig();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const goLiveAccess = useFeedGoLiveAccess();
  const messagingShopId = useRef<string | null>(null);
  const [tab, setTab] = useState<FeedTab>("foryou");
  const [wantedFlashId, setWantedFlashId] = useState<string | null>(null);
  const [audioEpoch, setAudioEpoch] = useState(0);
  const [startingLiveId, setStartingLiveId] = useState<string | null>(null);
  useFeedOrientation();
  useResumeFeedSoundWhenVisible();

  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const [nearZone, setNearZone] = useState<{
    city: string;
    commune: string;
    quartier: string;
    avenue: string;
  } | null>(null);
  useEffect(() => {
    // Apply coords + zone together so geo doesn't trigger two feed reloads.
    void getCurrentGeoCoords()
      .then(async (coords) => {
        const nextNear = { lat: coords.latitude, lng: coords.longitude };
        let nextZone: {
          city: string;
          commune: string;
          quartier: string;
          avenue: string;
        } | null = null;
        try {
          const place = await reverseGeocode(coords.latitude, coords.longitude);
          nextZone = {
            city: place.city || "",
            commune: place.commune || "",
            quartier: place.quartier || "",
            avenue: place.avenue || "",
          };
        } catch {
          nextZone = null;
        }
        setNear(nextNear);
        setNearZone(nextZone);
      })
      .catch(() => undefined);
  }, []);
  const [buyProduct, setBuyProduct] = useState<Product | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const productFeed = usePaginatedList<Product>({
    enabled: tab !== "wanted" && !(tab === "following" && !session),
    resetGroup: tab === "following" ? "following" : "foryou",
    cacheKey:
      tab === "following"
        ? `products:following:${session?.user?.id ?? ""}`
        : `products:foryou:${session?.user?.id ?? "guest"}:${near ? "near" : "all"}:${nearZone?.city ?? ""}:${nearZone?.commune ?? ""}:${nearZone?.quartier ?? ""}:${nearZone?.avenue ?? ""}`,
    prefetchRemaining: 4,
    deps: [
      tab,
      session?.user?.id,
      near?.lat,
      near?.lng,
      nearZone?.city,
      nearZone?.commune,
      nearZone?.quartier,
      nearZone?.avenue,
    ],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({
        status: "ACTIVE",
        limit: String(PUBLIC_PAGE_SIZE),
      });
      if (tab === "following") params.set("following", "1");
      if (tab === "foryou" && near) {
        params.set("nearLat", String(near.lat));
        params.set("nearLng", String(near.lng));
        if (nearZone?.city) params.set("nearCity", nearZone.city);
        if (nearZone?.commune) params.set("nearCommune", nearZone.commune);
        if (nearZone?.quartier) params.set("nearQuartier", nearZone.quartier);
        if (nearZone?.avenue) params.set("nearAvenue", nearZone.avenue);
      }
      if (cursor) params.set("cursor", cursor);
      return `/api/products?${params}`;
    },
    extract: (json) => {
      const data = json as { products?: Product[]; nextCursor?: string | null };
      return {
        items: data.products ?? [],
        nextCursor: data.nextCursor ?? null,
      };
    },
  });
  const products = productFeed.items;
  const setProducts = productFeed.setItems;
  const {
    busyId,
    joinChallenge,
    placeChallenges,
    ready: growthReady,
    surface,
  } = useGrowthSurface();
  const openLives = useOpenLives();
  /** Boutique dont on regarde les stories (avatar du mur). */
  const [storyShop, setStoryShop] = useState<Product["shop"] | null>(null);
  const storyShopIds = useStoryShops(
    tab === "foryou" || tab === "following"
      ? products.map((item) => item.shop.id)
      : [],
  );
  const nearbyShops = useNearbyShops(near, tab === "foryou");
  const feedRows = useMemo(() => {
    const woven =
      tab === "foryou"
        ? placeChallenges("feed", products, (item) => item.id)
        : products.map((item) => ({
            kind: "item" as const,
            item,
            key: item.id,
          }));
    type Row =
      | (typeof woven)[number]
      | { kind: "nearby"; key: string; shops: NearbyShop[] };
    if (tab !== "foryou" || !nearbyShops || nearbyShops.length < 2) {
      return woven as Row[];
    }
    // Chaque carte met d'autres boutiques en tête.
    const out: Row[] = [];
    let items = 0;
    let shown = 0;
    for (const row of woven) {
      out.push(row);
      if (row.kind !== "item") continue;
      items += 1;
      if (
        items === NEARBY_FIRST ||
        (items > NEARBY_FIRST && (items - NEARBY_FIRST) % NEARBY_EVERY === 0)
      ) {
        const shift = (shown * 3) % nearbyShops.length;
        out.push({
          kind: "nearby",
          key: `nearby:${items}`,
          shops: [...nearbyShops.slice(shift), ...nearbyShops.slice(0, shift)],
        });
        shown += 1;
      }
    }
    return out;
  }, [tab, products, placeChallenges, nearbyShops]);
  const closeStory = useCallback(() => setStoryShop(null), []);
  const loading = productFeed.loading;
  // Pour toi : attendre surface + 1ʳᵉ page pour peindre challenge/produit d’un coup (pas de flash)
  const holdFirstPaint =
    tab === "foryou"
      ? !growthReady || (loading && products.length === 0)
      : tab !== "wanted" && loading && products.length === 0;
  const snapRef = useRef<HTMLDivElement>(null);
  const loadMoreProducts = productFeed.loadMore;
  const [soundById, setSoundById] = useState<Record<string, VideoSoundState>>(
    {},
  );
  const [commentProductId, setCommentProductId] = useState<string | null>(null);
  const audioFocusId = useFeedAudioFocus();
  const prevAudioFocus = useRef<string | null>(null);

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

  function selectTab(next: FeedTab) {
    if (next === "foryou" || next === "following") {
      enableFeedSound(next === tab);
    }
    if (next === tab) {
      if (next === "foryou" || next === "following") {
        syncVisibleSoundIcon();
      }
      return;
    }
    resetFeedAudioFocus();
    resetAllPageMedia();
    setSoundById({});
    setAudioEpoch((n) => n + 1);
    setTab(next);
  }

  useLayoutEffect(() => {
    const nav = peekWantedNavigation();
    if (!nav) return;
    setTab("wanted");
    setWantedFlashId(nav.requestId);
  }, []);

  useEffect(() => {
    if (!wantedFlashId) return;
    const timer = window.setTimeout(() => setWantedFlashId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [wantedFlashId]);

  useEffect(() => {
    const goHome = () => {
      enableFeedSound();
      resetFeedAudioFocus();
      resetAllPageMedia();
      setSoundById({});
      setAudioEpoch((n) => n + 1);
      setTab("foryou");
    };
    window.addEventListener("ss:home-feed", goHome);
    return () => window.removeEventListener("ss:home-feed", goHome);
  }, []);

  useEffect(() => {
    resetFeedAudioFocus();
    resetAllPageMedia();
    setSoundById({});
  }, [tab, audioEpoch]);

  // Avant paint : 1ʳᵉ card (challenge ou image) dès l’ouverture, sans timeouts (flash)
  const firstFeedKey = feedRows[0]?.key ?? "";
  useLayoutEffect(() => {
    if (holdFirstPaint) return;
    if (tab !== "foryou" && tab !== "following") return;
    resetHomeFeedScroll(snapRef.current);
  }, [tab, audioEpoch, firstFeedKey, holdFirstPaint]);

  function syncVisibleSoundIcon() {
    const pin = getPinnedFeedAudioId();
    const id = pin ?? playFirstVisibleFeedSound();
    if (!id) return;
    requestFeedAudioFocus(id);
    setSoundById((prev) =>
      applyExclusiveVideoSound(prev, id, {
        muted: false,
        volume: (prev[id] ?? DEFAULT_VIDEO_SOUND).volume,
      }),
    );
  }

  // Story fermée : le son revient sur la carte visible.
  const storyWasOpen = useRef(false);
  useEffect(() => {
    if (storyShop) {
      storyWasOpen.current = true;
      return;
    }
    if (!storyWasOpen.current) return;
    storyWasOpen.current = false;
    syncVisibleSoundIcon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyShop]);

  const productSoundKey = `${products.length}:${products[0]?.id ?? ""}:${products.at(-1)?.id ?? ""}`;

  useEffect(() => {
    if (tab === "wanted" || loading || products.length === 0) return;
    const id = window.setTimeout(() => {
      enableFeedSound(false);
      syncVisibleSoundIcon();
    }, 120);
    return () => window.clearTimeout(id);
  }, [tab, audioEpoch, productSoundKey, loading]);

  /* Son auto = card la plus visible (scores IO / scroll). Pas de pin 1re card :
     sur iOS le pin restait collé et le fil ne démutait plus au scroll. */

  function mediaSound(id: string): VideoSoundState {
    const volume = soundById[id]?.volume ?? DEFAULT_VIDEO_SOUND.volume;
    return {
      volume,
      muted: audioFocusId !== id,
    };
  }

  function soundFor(id: string): VideoSoundState {
    return mediaSound(id);
  }

  function activateSound(id: string) {
    enableFeedSound(false);
    requestFeedAudioFocus(id);
    setSoundById((prev) =>
      applyExclusiveVideoSound(prev, id, {
        muted: false,
        volume: (prev[id] ?? DEFAULT_VIDEO_SOUND).volume,
      }),
    );
  }

  // Précharge pagination plus tôt (lot en mémoire comme TikTok)
  const prefetchAt = Math.max(0, feedRows.length - 5);
  const activeSnapIndex = useSnapActiveIndex(
    snapRef,
    feedRows.length,
    `${tab}:${audioEpoch}`,
  );
  useFeedPageSnap(snapRef, tab === "foryou" || tab === "following");
  useFeedRowPaging(snapRef, tab !== "wanted" && feedRows.length > 0);

  // Son TikTok : index snap → une card, ferme la précédente / ouvre la suivante
  useEffect(() => {
    if (tab !== "foryou" && tab !== "following") {
      setFeedSnapAudioFocus(null);
      return;
    }
    const row = feedRows[activeSnapIndex];
    if (!row || row.kind === "challenge" || !("item" in row)) {
      setFeedSnapAudioFocus(null);
      return;
    }
    const p = row.item;
    const hasAudio =
      productHasVideo(p.images) || Boolean(soundOf(p));
    setFeedSnapAudioFocus(hasAudio ? p.id : null);
  }, [activeSnapIndex, feedRows, tab]);

  useEffect(() => {
    if (tab !== "foryou" && tab !== "following") return;
    const urls: string[] = [];
    for (
      let i = Math.max(0, activeSnapIndex - FEED_WARM_RADIUS);
      i <=
      Math.min(feedRows.length - 1, activeSnapIndex + FEED_WARM_RADIUS + 1);
      i += 1
    ) {
      const row = feedRows[i];
      if (!row || row.kind === "challenge" || !("item" in row)) continue;
      const images = row.item.images;
      const first = images.find((u) => isVideoUrl(u)) ?? images[0];
      if (first) urls.push(first);
    }
    warmFeedMediaBatch(urls);
  }, [activeSnapIndex, feedRows, tab]);

  useEffect(() => {
    const root = document.querySelector(".app-main");
    if (!root) return;
    const onScroll = () => {
      productFeed.noteUserScroll();
      unpinFeedAudio();
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, [productFeed.noteUserScroll]);

  function setShopFollowed(
    shopId: string,
    followed: boolean,
    followersCount?: number,
  ) {
    setProducts((prev) => {
      if (!followed && tab === "following") {
        return prev.filter((p) => p.shop.id !== shopId);
      }
      return prev.map((p) => {
        if (p.shop.id !== shopId) return p;
        const was = Boolean(p.shop.followedByMe);
        const nextCount =
          typeof followersCount === "number"
            ? followersCount
            : Math.max(
                0,
                (p.shop.followersCount ?? 0) +
                  (followed === was ? 0 : followed ? 1 : -1),
              );
        return {
          ...p,
          shop: {
            ...p.shop,
            followedByMe: followed,
            followersCount: nextCount,
          },
        };
      });
    });
  }

  async function openOrStartLive(
    product: Product,
    liveId?: string | null,
  ) {
    if (liveId) {
      router.push(`/live/${liveId}`);
      return;
    }
    if (!session) {
      setAuthOpen(true);
      return;
    }
    if (startingLiveId === product.id) return;
    setStartingLiveId(product.id);
    try {
      const { res, data } = await startProductLive(product);
      if (!res.ok || !data?.live?.id) {
        throw new Error(data?.error ?? "Impossible de démarrer le live");
      }
      notifyOpenLivesChanged();
      router.push(`/live/${data.live.id}`);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Impossible de démarrer le live",
      );
    } finally {
      setStartingLiveId(null);
    }
  }

  async function messageShop(product: Product) {
    if (!session) {
      setAuthOpen(true);
      return;
    }
    const shopId = product.shop.id;
    if (messagingShopId.current === shopId) return;
    messagingShopId.current = shopId;
    try {
      const { res, data } = await fetchJson<{
        conversation?: { id: string };
        error?: string;
      }>("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopId,
          productId: product.id,
          message: `${t("shop.interestedIn")} ${product.title}.`,
        }),
      });
      if (!res.ok || !data?.conversation?.id) {
        throw new Error(data?.error ?? t("feed.conversationFailed"));
      }
      router.push(`/messages/${data.conversation.id}`);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : t("feed.conversationFailed"),
      );
    } finally {
      messagingShopId.current = null;
    }
  }

  function applyFavorite(id: string, next: FavoriteState) {
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...next } : p)));
  }

  async function onFavorite(product: Product) {
    if (!session) {
      setAuthOpen(true);
      return;
    }
    const ok = await toggleFavorite(product, (next) => applyFavorite(product.id, next));
    if (!ok) toast.error(t("feed.favFailed"));
  }

  async function toggleLike(product: Product, opts?: { forceLike?: boolean }) {
    if (!session) {
      setAuthOpen(true);
      return;
    }
    if (opts?.forceLike && product.likedByMe) return;
    await withLikeLock(product.id, () => runToggleLike(product));
  }

  /** Double appui sur une carte : les cœurs partent du doigt vers « J'aime ». */
  function likeFromWall(product: Product, point: { x: number; y: number }) {
    launchHearts(point.x, point.y, document.querySelector(`[data-like="${product.id}"]`));
    void toggleLike(product, { forceLike: true });
  }

  async function runToggleLike(product: Product) {
    const wasLiked = product.likedByMe;
    const nextLiked = !wasLiked;
    setProducts((prev) =>
      prev.map((p) =>
        p.id === product.id
          ? {
              ...p,
              likedByMe: nextLiked,
              likesCount: Math.max(0, p.likesCount + (nextLiked ? 1 : -1)),
            }
          : p,
      ),
    );

    const method = wasLiked ? "DELETE" : "POST";
    const { res, data } = await fetchJson<{
      liked?: boolean;
      likesCount?: number;
      error?: string;
    }>(`/api/products/${product.id}/like`, { method });

    if (!res.ok) {
      setProducts((prev) =>
        prev.map((p) =>
          p.id === product.id
            ? {
                ...p,
                likedByMe: wasLiked,
                likesCount: product.likesCount,
              }
            : p,
        ),
      );
      toast.error(data?.error ?? t("feed.likeFailed"));
      return;
    }

    setProducts((prev) =>
      prev.map((p) =>
        p.id === product.id
          ? {
              ...p,
              likedByMe: Boolean(data?.liked),
              likesCount: data?.likesCount ?? p.likesCount,
            }
          : p,
      ),
    );
  }

  const topBar = useTopBar();

  function tabClass(id: FeedTab, overlay: boolean) {
    const on = tab === id;
    return cn(
      "cursor-pointer pb-1",
      overlay && "drop-shadow-[0_1px_8px_rgba(0,0,0,0.75)]",
      on
        ? overlay
          ? "border-b-2 border-primary text-white"
          : "border-b-2 border-primary text-foreground"
        : overlay
          ? "text-white/80"
          : "text-muted-foreground",
    );
  }

  const tabs = (overlay = false) => (
    <>
      <ScrollAdFeedSurface on={tab !== "wanted"} />
      <div
        data-feed-tabs
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 px-3 pb-2.5 pt-[max(0.65rem,env(safe-area-inset-top))] text-[13px] font-semibold sm:text-sm",
          overlay
            ? "border-0 bg-gradient-to-b from-black/55 via-black/20 to-transparent"
            : "border-0 bg-transparent",
        )}
      >
        {topBar?.brand}
        <div className="flex min-w-0 justify-center gap-3.5 sm:gap-6">
        <button
          type="button"
          data-feed-sound="1"
          data-on={tab === "following"}
          onClick={() => selectTab("following")}
          className={tabClass("following", overlay)}
        >
          {t("feed.tabFollowing")}
        </button>
        <button
          type="button"
          data-feed-sound="1"
          data-on={tab === "foryou"}
          onClick={() => selectTab("foryou")}
          className={tabClass("foryou", overlay)}
        >
          {t("feed.tabForYou")}
        </button>
        <button
          type="button"
          data-on={tab === "wanted"}
          onClick={() => selectTab("wanted")}
          className={tabClass("wanted", overlay)}
        >
          {t("feed.tabWanted")}
        </button>
        </div>
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5",
            overlay &&
              "[&>a]:border-white/20 [&>a]:bg-black/35 [&>a]:text-white [&>button]:border-white/20 [&>button]:bg-black/35 [&>button]:text-white",
          )}
        >
          {topBar?.actions}
        </div>
      </div>
    </>
  );

  if (holdFirstPaint) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {tabs()}
        <PageLoader />
      </div>
    );
  }

  if (tab === "following" && !session) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {tabs()}
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p className="font-heading text-lg font-bold">
            {t("feed.loginToFollowTitle")}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("feed.loginToFollowHint")}
          </p>
          <Link
            href="/auth/login"
            className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {t("auth.login")}
          </Link>
        </div>
      </div>
    );
  }

  if (tab === "wanted") {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {tabs()}
        <div className="feed-wanted-scroll flex-1 overflow-y-auto px-4 py-3">
          <WantedHomePane highlightedId={wantedFlashId} />
        </div>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {tabs()}
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          {tab === "following" ? (
            <>
              <MyLivesChip className="mb-5" />
              <p className="font-heading text-lg font-bold">
                {t("feed.emptyFollowingTitle")}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("feed.emptyFollowingHint")}
              </p>
              <button
                type="button"
                onClick={() => selectTab("foryou")}
                className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
              >
                {t("feed.exploreForYou")}
              </button>
            </>
          ) : (
            <>
              <p className="font-heading text-lg font-bold">
                {t("feed.emptyForYouTitle")}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("feed.emptyForYouHint")}
              </p>
              <Link
                href="/publish"
                className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
              >
                {t("nav.publish")}
              </Link>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="feed-reel-root relative flex h-full min-h-0 flex-col overflow-hidden">
      {/* Téléphone : sur la vidéo. Deux cartes : barre fixe (globals.css). */}
      <div className="feed-head pointer-events-none absolute inset-x-0 top-0 z-30">
        <div className="pointer-events-auto">{tabs(true)}</div>
        <div className="feed-head-extras">
          {tab === "foryou" ? (
            <div className="pointer-events-auto">
              <GrowthFeedFormats variant="feed" />
            </div>
          ) : null}
          {tab === "following" ? (
            <div className="flex justify-center">
              <MyLivesChip className="pointer-events-auto" />
            </div>
          ) : null}
        </div>
      </div>
      {tab === "foryou" || tab === "following" ? <LiveScrollTeaser /> : null}

      <div
        key={tab}
        ref={snapRef}
        className="feed-snap feed-product-list min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        data-experiment-id={appConfig.experimentId ?? undefined}
        onScroll={() => {
          productFeed.noteUserScroll();
          unpinFeedAudio();
        }}
      >
        {feedRows.map((row, index) => {
          if (row.kind === "challenge") {
            // Tableau « Challenges du moment » : celui de cet emplacement
            // en avant, puis les autres encore ouverts.
            const board = [
              row.challenge,
              ...(surface?.challenges ?? []).filter(
                (other) => other.id !== row.challenge.id && !other.done,
              ),
            ];
            return (
              <article
                key={`${tab}:${row.key}`}
                className="feed-snap-item feed-challenge-item relative col-span-2 flex h-full min-h-full w-full shrink-0 flex-col overflow-hidden md:px-0"
              >
                <ChallengesBoardCard
                  challenges={board}
                  busyId={busyId}
                  onJoin={(challenge) => void joinChallenge(challenge.id)}
                />
              </article>
            );
          }
          if (row.kind === "nearby") {
            return (
              <article
                key={`${tab}:${row.key}`}
                className="feed-snap-item relative flex h-full min-h-full w-full shrink-0 flex-col overflow-hidden"
              >
                <NearbyShopsCard shops={row.shops} />
              </article>
            );
          }
          const p = row.item;
          const live = matchOpenLive(openLives, {
            productId: p.id,
            ownerUserId: p.shop.ownerUserId,
            shopId: p.shop.id,
            shopSlug: p.shop.slug,
          });
          const liveId = live?.id ?? null;
          const showGoLive =
            canShowFeedGoLive(goLiveAccess, p.shop) && !liveId;
          const subscribers =
            typeof p.shop.followersCount === "number"
              ? p.shop.followersCount
              : (p.viewsCount ?? 0);
          return (
            <DwellArticle
              key={`${tab}:${p.id}`}
              productId={p.id}
              enabled={Boolean(session)}
              soundOn={!soundFor(p.id).muted}
              className="feed-snap-item relative flex h-full min-h-full w-full shrink-0 flex-col justify-end overflow-hidden [transform:translateZ(0)] [isolation:isolate]"
            >
              <ProductImageCarousel
                images={p.images}
                fit="cover"
                wall
                overlay
                className="absolute inset-0"
                muted={mediaSound(p.id).muted}
                volume={mediaSound(p.id).volume}
                hasSoundtrack={Boolean(soundOf(p))}
                clipMs={soundOf(p) ? appConfig.clipMs : undefined}
                motions={p.imageMotions}

                montage={p.montage}

                montageLogoUrl={p.shop.logoUrl ?? null}
                feedWarm={isFeedIndexWarm(index, activeSnapIndex)}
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
                onDoubleLike={(point) => {
                  likeFromWall(p, point);
                  return true;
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
              {index === prefetchAt || index === feedRows.length - 1 ? (
                <FeedLoadTrigger
                  onNearEnd={loadMoreProducts}
                  disabled={!productFeed.hasMore}
                />
              ) : null}

              <div className="feed-card-chip absolute left-3 z-10 flex max-w-[70%] flex-col gap-1.5 sm:left-4">
                {productHasVideo(p.images) ? (
                  <span className="w-fit rounded-full border border-white/25 bg-black/45 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
                    {t("buy.realVideo")}
                  </span>
                ) : (
                  <span className="w-fit rounded-full border border-white/25 bg-black/45 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
                    {categoryLabel(t, p.category)}
                  </span>
                )}
              </div>

              {showGoLive ? (
                <FeedGoLiveCluster
                  count={subscribers}
                  locale={locale}
                  busy={startingLiveId === p.id}
                  onPress={() => void openOrStartLive(p, liveId)}
                />
              ) : null}

              <div
                className="feed-actions-rail feed-rail-app absolute right-1 z-20 flex w-[52px] flex-col items-center gap-2 sm:right-2"
                data-live={liveId ? "" : undefined}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!session) {
                      setAuthOpen(true);
                      return;
                    }
                    router.push(
                      `/ai-chat?product=${encodeURIComponent(p.id)}&shop=${encodeURIComponent(p.shop.slug)}`,
                    );
                  }}
                  className="ai-chat-rail-hit grid cursor-pointer place-items-center"
                  aria-label="IA Chat"
                >
                  <span className="ai-chat-rail-btn grid size-11 place-items-center rounded-full border-2 border-white bg-primary text-white">
                    <Sparkles className="size-[18px]" />
                  </span>
                </button>
                <FollowShopButton
                  slug={p.shop.slug}
                  followedByMe={Boolean(p.shop.followedByMe)}
                  isOwnShop={
                    Boolean(session?.user?.id) &&
                    p.shop.ownerUserId === session?.user?.id
                  }
                  icon
                  count={p.shop.followersCount ?? 0}
                  onChange={(followed, followersCount) =>
                    setShopFollowed(p.shop.id, followed, followersCount)
                  }
                  onMessage={() => void messageShop(p)}
                  avatar={
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (liveId) {
                          router.push(`/live/${liveId}`);
                          return;
                        }
                        // Avatar : stories de cette boutique, sinon sa page.
                        if (storyShopIds.has(p.shop.id)) {
                          resetFeedAudioFocus();
                          setStoryShop(p.shop);
                          return;
                        }
                        router.push(`/shop/${p.shop.slug}`);
                      }}
                      className="grid place-items-center"
                      aria-label={p.shop.name}
                    >
                      <ShopLiveAvatar
                        name={p.shop.name}
                        logoUrl={p.shop.logoUrl}
                        live={Boolean(liveId)}
                        story={storyShopIds.has(p.shop.id)}
                        className="size-11"
                      />
                    </button>
                  }
                />
                <button
                  type="button"
                  onClick={() => toggleLike(p)}
                  aria-pressed={p.likedByMe}
                  className="grid cursor-pointer place-items-center"
                  aria-label={
                    p.likesCount
                      ? `${t("feed.like")} (${p.likesCount})`
                      : t("feed.like")
                  }
                >
                  <span
                    data-like={p.id}
                    className={cn(
                      "feed-rail-icon size-10",
                      p.likedByMe ? "text-[#ff3863]" : "text-white",
                    )}
                  >
                    <FavoriteHeart liked={p.likedByMe} className="size-7" />
                  </span>
                  <AnimatedCounter
                    value={p.likesCount || 0}
                    format={(n) => compactCount(n, locale)}
                    className="text-xs font-extrabold leading-none text-white drop-shadow"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setCommentProductId(p.id)}
                  className="grid cursor-pointer place-items-center"
                  aria-label={t("feed.comments")}
                >
                  <span className="feed-rail-icon size-9 text-white">
                    <MessageCircle className="size-7" />
                  </span>
                  <span className="text-xs font-extrabold leading-none text-white drop-shadow">
                    {compactCount(p.commentsCount || 0, locale)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void onFavorite(p)}
                  aria-pressed={Boolean(p.favoritedByMe)}
                  className="feed-rail-favorite grid cursor-pointer place-items-center"
                  aria-label={t(p.favoritedByMe ? "feed.favRemove" : "feed.favAdd")}
                >
                  <span
                    className={cn(
                      "feed-rail-icon size-[34px]",
                      p.favoritedByMe ? "text-[#FFD600]" : "text-white",
                    )}
                  >
                    <FavoriteHeart
                      kind="favorite"
                      liked={Boolean(p.favoritedByMe)}
                      className="size-[26px]"
                    />
                  </span>
                  <AnimatedCounter
                    value={p.favoritesCount || 0}
                    format={(n) => compactCount(n, locale)}
                    className="text-xs font-extrabold leading-none text-white drop-shadow"
                  />
                </button>
                <ShareMenu
                  title={p.title}
                  productId={p.id}
                  text={`${p.title} — ${formatMoney(p.priceCents, p.currency)} ${t("product.onShipShop")}`}
                  url={`${typeof window !== "undefined" ? window.location.origin : ""}/product/${p.id}`}
                  align="end"
                  side="left"
                  triggerClassName="grid cursor-pointer place-items-center border-0 bg-transparent p-0"
                >
                  <span
                    className="feed-rail-icon size-9 text-white"
                    aria-label={t("feed.share")}
                  >
                    <ShareArrowIcon className="size-7" />
                  </span>
                  <span className="text-xs font-extrabold leading-none text-white drop-shadow">
                    {compactCount(p.sharesCount || 0, locale)}
                  </span>
                </ShareMenu>
                {/* Direct en cours : le cadeau ouvre le direct, comme l'app. */}
                {liveId ? (
                  <button
                    type="button"
                    onClick={() => router.push(`/live/${liveId}`)}
                    className="grid cursor-pointer place-items-center"
                    aria-label="Envoyer un cadeau en live"
                  >
                    <span className="feed-rail-icon size-9 text-[#ff8a3d]">
                      <Gift className="size-[26px]" />
                    </span>
                  </button>
                ) : null}
              </div>

              <div className="feed-buy-pad relative z-10 mt-auto px-3 pt-3 text-white sm:px-4">
                <FeedTapZone className="pr-12" onDoubleTap={(point) => likeFromWall(p, point)}>
                  {p.sponsored ? (
                    <SponsoredMark productId={p.id} boost={p.boost} className="mb-2" />
                  ) : null}
                  <div className="mb-2 flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <ShopBrand
                        name={p.shop.name}
                        slug={p.shop.slug}
                        logoUrl={p.shop.logoUrl}
                        liveId={liveId}
                        showAt={false}
                        className="min-w-0"
                        nameClassName="text-sm text-white underline-offset-2 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      />
                      <p className="pl-10 text-[11px] text-white/70">
                        {compactCount(p.viewsCount || p.likesCount || 0, locale)}{" "}
                        {t("discover.views")}
                      </p>
                    </div>
                  </div>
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
                    <p data-caption className="feed-buy-text mb-2 line-clamp-2 cursor-pointer text-xs text-white/85">
                      {p.description}
                    </p>
                  )}
                </FeedTapZone>
                <FeedBuyCard
                  product={p}
                  onBuy={() => setBuyProduct(p)}
                  buyLabel={t("buy.cta")}
                  reviewsLabel={t("feed.reviews")}
                  locale={locale}
                />
              </div>
            </DwellArticle>
          );
        })}
        {productFeed.hasMore ? (
          <FeedLoadSentinel
            onVisible={loadMoreProducts}
            resumeKey={`${products.length}:${productFeed.loadingMore ? 1 : 0}`}
          />
        ) : null}
        {productFeed.loadingMore ? (
          <p className="py-4 text-center text-xs text-muted-foreground md:col-span-2">
            …
          </p>
        ) : null}
      </div>
      <ProductCommentsSheet
        productId={commentProductId}
        open={Boolean(commentProductId)}
        onOpenChange={(open) => {
          if (!open) setCommentProductId(null);
        }}
        onCountChange={(id, count) =>
          setProducts((prev) =>
            prev.map((p) => (p.id === id ? { ...p, commentsCount: count } : p)),
          )
        }
      />
      <ShopStoryViewer
        shopId={storyShop?.id ?? null}
        fallbackName={storyShop?.name}
        fallbackLogoUrl={storyShop?.logoUrl}
        onClose={closeStory}
      />
      <BuyProductSheet
        product={buyProduct}
        open={Boolean(buyProduct)}
        onOpenChange={(open) => {
          if (!open) setBuyProduct(null);
        }}
        onFavoriteChange={applyFavorite}
      />
      <Sheet open={authOpen} onOpenChange={setAuthOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl bg-surface">
          <SheetHeader>
            <SheetTitle>{t("buy.loginTitle")}</SheetTitle>
          </SheetHeader>
          <div className="p-4">
            <AuthInline holdMedia onSuccess={() => setAuthOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
