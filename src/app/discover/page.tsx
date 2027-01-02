"use client";

import { ProductGridSkeleton } from "@/components/motion/skeleton";
import { BusinessEntries } from "@/components/business-entries";
import { TodayLives } from "@/components/events/today-lives";
import { EventSearchResults, useEventSearch } from "@/components/events/event-search-results";
import { staggerDelay } from "@/lib/motion";
import { BuyProductSheet } from "@/components/buy-product-sheet";
import { FeedLoadSentinel } from "@/components/feed-load-trigger";
import { SponsoredMark } from "@/components/sponsored-mark";
import { FeedSoundtrackPlayer } from "@/components/feed-soundtrack-player";
import { soundOf } from "@/lib/video-mix/client";
import { ChallengeCard } from "@/components/growth/challenge-card";
import { SellerMeta } from "@/components/growth/cover-image";
import {
    GrowthFeedFormats,
    highlightAudioKey,
} from "@/components/growth/feed-formats";
import { EventCarousel } from "@/components/event-carousel";
import { HScroll } from "@/components/h-scroll";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { ProductImageCarousel } from "@/components/product-image-carousel";
import { ProductPriceTag } from "@/components/product-price-tag";
import { Input } from "@/components/ui/input";
import {
    DEFAULT_VIDEO_SOUND,
    VideoSoundButton,
    productHasVideo,
    type VideoSoundState,
} from "@/components/video-sound-button";
import { CATEGORIES, categoryFilter, type CategoryId } from "@/lib/categories";
import {
    requestFeedAudioFocus,
    resetFeedAudioFocus,
    unpinFeedAudio,
    useFeedAudioFocus,
} from "@/lib/feed-audio-focus";
import { applyExclusiveVideoSound } from "@/lib/feed-video-sound";
import { firstVisualUrl } from "@/lib/growth/challenge-look";
import { useGrowthSurface } from "@/lib/growth/use-growth-surface";
import { PUBLIC_PAGE_SIZE } from "@/lib/list-cursor";
import { mediaCoverUrl } from "@/lib/media";
import { eventWhen } from "@/lib/events/when";
import { authClient } from "@/lib/auth-client";
import { eventCardPoster, upcomingEvents, usePublicEvents } from "@/lib/public-events";
import {
    disableFeedSound,
    enableFeedSound,
} from "@/lib/try-play-media";
import { useAppConfig } from "@/lib/use-app-config";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { ScrollAdFeedSurface } from "@/lib/use-scroll-ad";
import type { UserLocale } from "@/lib/user-locale";
import { usePartnerAccount } from "@/lib/use-work-account";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import {
    BookOpen,
    Car,
    ChevronRight,
    Cpu,
    Dumbbell,
    Gamepad2,
    HeartPulse,
    Home,
    MapPin,
    Play,
    Search,
    Shirt,
    Footprints,
    ShoppingBag,
    Sparkles,
    SprayCan,
    Bubbles,
    Droplets,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Product = {
  id: string;
  title: string;
  priceCents: number;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  promoTier?: string | null;
  currency?: string;
  quantity?: number;
  status?: string;
  soldCount?: number;
  images: string[];
  imageMotions?: string[];

  /** Vidéo produit faite à partir des photos (recette jouée en direct). */

  montage?: unknown;
  colors?: string[];
  sizes?: string[];
  category: string;
  soundtrackStartMs?: number;
  likesCount?: number;
  viewsCount?: number;
  soundtrack?: { audioUrl: string; durationMs?: number } | null;
  shop?: { id: string; name: string; logoUrl?: string | null };
  boosted?: boolean;
  sponsored?: boolean;
  /** Jeton de placement ShipBoost (suivi des impressions visibles) */
  boost?: { token: string; minMs?: number; minRatioPct?: number } | null;
};

const CATEGORY_ICON: Record<string, LucideIcon> = {
  Tech: Cpu,
  Vêtements: Shirt,
  Chaussures: Footprints,
  "Sacs & bijoux": ShoppingBag,
  Maison: Home,
  Gaming: Gamepad2,
  Beauté: Sparkles,
  Parfum: SprayCan,
  Savon: Bubbles,
  Lotion: Droplets,
  Santé: HeartPulse,
  Auto: Car,
  Livres: BookOpen,
  Sport: Dumbbell,
};

function clipLabel(durationMs?: number) {
  if (!durationMs || durationMs < 1000) return null;
  const total = Math.round(durationMs / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

type CardEntry = {
  key: string;
  product: Product;
};

function hasAudio(p: Product) {
  return Boolean(soundOf(p)) || productHasVideo(p.images);
}

/** Médias carte Discover : URLs valides, cover fiable si pas de vidéo. */
function cardMediaUrls(product: Product, max = 8) {
  const urls = product.images.filter((u) => Boolean(u?.trim()));
  if (!urls.length) return [];
  if (hasAudio(product)) return urls.slice(0, max);
  const cover = mediaCoverUrl(urls);
  return cover ? [cover] : urls.slice(0, 1);
}

/** Toute première visite : la section garde sa place en attendant la liste. */
function EventsPlaceholder({ title }: { title: string }) {
  return (
    <section className="mb-6" aria-busy="true">
      <h2 className="mb-3.5 font-heading text-[1.05rem] font-bold tracking-tight">{title}</h2>
      <div className="flex gap-2.5 overflow-hidden">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="w-44 shrink-0 rounded-2xl border border-border bg-surface md:w-[22.625rem]">
            <div className="aspect-[3/4] animate-pulse motion-reduce:animate-none md:aspect-auto md:h-[14.5rem]" />
          </div>
        ))}
      </div>
    </section>
  );
}

export default function DiscoverPage() {
  const { t, locale } = useI18n();
  const appConfig = useAppConfig();
  const knownEvents = usePublicEvents();
  const liveEvents = knownEvents ? upcomingEvents(knownEvents) : null;
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [buyProduct, setBuyProduct] = useState<Product | null>(null);
  const [soundById, setSoundById] = useState<Record<string, VideoSoundState>>(
    {},
  );
  const [userPinned, setUserPinned] = useState<string | null>(null);
  const [audioOff, setAudioOff] = useState(false);
  const audioFocusId = useFeedAudioFocus();
  const prevAudioFocus = useRef<string | null>(null);
  const visibleRef = useRef(new Set<string>());

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(q.trim()), 200);
    return () => clearTimeout(timer);
  }, [q]);

  const feed = usePaginatedList<Product>({
    prefetchRemaining: 4,
    resetGroup: `discover:${category ?? ""}:${debouncedQ}`,
    cacheKey: `discover:${category ?? ""}:${debouncedQ}`,
    deps: [debouncedQ, category],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({
        status: "ACTIVE",
        limit: String(PUBLIC_PAGE_SIZE),
      });
      if (debouncedQ) params.set("q", debouncedQ);
      if (category) params.set("category", category);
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

  const dealsFeed = usePaginatedList<Product>({
    prefetchRemaining: 2,
    resetGroup: "discover:deals",
    cacheKey: "discover:deals",
    deps: [],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({
        status: "ACTIVE",
        deals: "1",
        limit: String(PUBLIC_PAGE_SIZE),
      });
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

  const products = feed.items;
  const popularCats = useMemo(() => {
    const rows: { id: CategoryId; image: string }[] = [];
    for (const c of CATEGORIES) {
      const hit = products.find(
        (p) => categoryFilter(c.id).includes(p.category) && firstVisualUrl(p.images),
      );
      const image = hit ? firstVisualUrl(hit.images) : null;
      if (image) rows.push({ id: c.id, image });
    }
    return rows;
  }, [products]);
  const featuredEntries: CardEntry[] = products
    .slice(0, 12)
    .map((product, index) => ({
      key: `featured:${product.id}:${index}`,
      product,
    }));
  const videoEntries: CardEntry[] = products
    .filter((p) => hasAudio(p))
    .slice(0, 12)
    .map((product, index) => ({
      key: `video:${product.id}:${index}`,
      product,
    }));
  const budgetEntries: CardEntry[] = [...products]
    .sort((a, b) => a.priceCents - b.priceCents)
    .slice(0, 12)
    .map((product, index) => ({
      key: `budget:${product.id}:${index}`,
      product,
    }));
  const dealsEntries: CardEntry[] = dealsFeed.items
    .slice(0, 12)
    .map((product, index) => ({
      key: `deals:${product.id}:${index}`,
      product,
    }));
  const resultEntries: CardEntry[] = products.map((product, index) => ({
    key: `results:${product.id}:${index}`,
    product,
  }));
  const { busyId, joinChallenge, placeChallenges, surface } =
    useGrowthSurface();
  const partner = usePartnerAccount();
  const momentHighlight = surface?.highlights?.find(
    (item, index) => item.hasVideo && index === 0,
  );
  const momentAudioKey = momentHighlight
    ? highlightAudioKey(momentHighlight.id)
    : null;
  /** Une recherche en cours : seuls ses résultats sont montrés, comme dans l'app. */
  const searching = debouncedQ !== "";
  const { data: session } = authClient.useSession();
  const eventHits = useEventSearch(debouncedQ, session?.user?.id ?? null);
  const resultRows = useMemo(() => {
    const rows = placeChallenges("discover", resultEntries, (entry) => entry.key);
    return searching ? rows.filter((row) => row.kind !== "challenge") : rows;
  }, [resultEntries, placeChallenges, searching]);

  // Entrée en cascade (comme l'app) : 8 premières tuiles, à l'arrivée d'une
  // nouvelle liste seulement (1er chargement, nouvelle recherche / filtre).
  // Fenêtre de 900 ms ; la pagination et les remontages ne s'animent pas.
  const firstRowKey = resultRows[0]?.key ?? null;
  const [entranceSource, setEntranceSource] = useState<string | null>(null);
  const [entrance, setEntrance] = useState<Map<string, number> | null>(null);
  if (firstRowKey && firstRowKey !== entranceSource) {
    // Calculé pendant le rendu : la 1re image porte déjà l'animation (pas de flash).
    setEntranceSource(firstRowKey);
    setEntrance(
      new Map(resultRows.slice(0, 8).map((row, index) => [row.key, staggerDelay(index)] as const)),
    );
  }
  useEffect(() => {
    if (!entrance) return;
    const stop = setTimeout(() => setEntrance(null), 900);
    return () => clearTimeout(stop);
  }, [entrance]);

  useEffect(() => {
    const root = document.querySelector(".app-main");
    if (!root) return;
    const onScroll = () => {
      feed.noteUserScroll();
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, [feed.noteUserScroll]);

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

  useEffect(() => {
    setUserPinned(null);
    setAudioOff(false);
    resetFeedAudioFocus();
    setSoundById({});
    visibleRef.current.clear();
  }, [debouncedQ, category]);

  function soundOn(cardKey: string) {
    return !audioOff && audioFocusId === cardKey;
  }

  function mediaSound(cardKey: string): VideoSoundState {
    const volume = soundById[cardKey]?.volume ?? DEFAULT_VIDEO_SOUND.volume;
    return { volume, muted: !soundOn(cardKey) };
  }

  function soundFor(cardKey: string): VideoSoundState {
    return mediaSound(cardKey);
  }

  function activateSound(cardKey: string) {
    enableFeedSound(false);
    requestFeedAudioFocus(cardKey);
    setSoundById((prev) =>
      applyExclusiveVideoSound(prev, cardKey, {
        muted: false,
        volume: (prev[cardKey] ?? DEFAULT_VIDEO_SOUND).volume,
      }),
    );
  }

  /** Pas d'enchaînement : le son d'une autre carte se demande d'un clic. */
  const playNext = useCallback((_fromCardKey: string) => {}, []);

  const onTileVisible = useCallback(
    (cardKey: string, visible: boolean) => {
      if (visible) visibleRef.current.add(cardKey);
      else visibleRef.current.delete(cardKey);
    },
    [],
  );

  function onTileActivate(cardKey: string) {
    setAudioOff(false);
    if (userPinned === cardKey) {
      setUserPinned(null);
      setSoundById({});
      unpinFeedAudio();
      return;
    }
    setUserPinned(cardKey);
    if (!soundFor(cardKey).muted) {
      requestFeedAudioFocus(cardKey);
      return;
    }
    activateSound(cardKey);
  }

  return (
    <div className="discover-scroll px-4 pb-4 pt-3 md:px-8">
      <ScrollAdFeedSurface on />
      <h1 className="mb-4 font-heading text-[1.75rem] font-extrabold tracking-tight">
        {t("nav.discover")}
      </h1>
      <div className="mb-5 flex h-12 items-center gap-2 rounded-full border border-field-border bg-field px-4 sm:h-[3.4rem]">
        <Search className="size-5 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("discover.searchPlaceholder")}
          className="h-full border-0 bg-transparent px-0 text-base shadow-none focus-visible:ring-0"
        />
      </div>

      {searching ? <EventSearchResults events={eventHits} /> : null}

      {searching ? null : (
      <>
      <TodayLives />
      {liveEvents === null ? (
        <EventsPlaceholder title={t("tickets.events")} />
      ) : liveEvents.length ? (
        <section className="mb-6">
          <h2 className="mb-3.5 font-heading text-[1.05rem] font-bold tracking-tight">
            {t("tickets.events")}
          </h2>
          <EventCarousel>
            {liveEvents.map((event) => {
              const poster = eventCardPoster(event);
              return (
                <Link
                  key={event.id}
                  href={`/events/${event.id}`}
                  // Tablette : la largeur de 2 cards (2 × 11 rem + l'écart).
                  className="w-44 shrink-0 overflow-hidden rounded-2xl border border-border bg-surface no-underline md:w-[22.625rem]"
                >
                  <div
                    className="relative aspect-[3/4] bg-cover bg-center md:aspect-auto md:h-[14.5rem]"
                    style={{ backgroundImage: `url(${poster})` }}
                  >
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                    <span className="absolute left-2 top-2 rounded-full bg-[#ff4d8d] px-2 py-0.5 text-[10px] font-extrabold text-white">
                      {event.organizerKind === "ORGANIZATION" ? "CONCERT" : "ÉVÉNEMENT"}
                    </span>
                    {event.liveEnabled ? (
                      <span className="absolute right-2 top-2 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                        ● DIRECT
                      </span>
                    ) : null}
                    <div className="absolute inset-x-0 bottom-0 p-2.5 md:p-3.5">
                      <p className="line-clamp-2 text-sm font-extrabold text-white md:text-lg md:leading-tight">
                        {event.title}
                      </p>
                      <p className="truncate text-[11px] text-white/70 md:mt-0.5 md:text-[13px]">
                        {event.organizerName}
                      </p>
                      {/* Jamais coupée : la date et l'heure passent à la ligne s'il le faut. */}
                      <p className="mt-0.5 text-[11px] font-extrabold leading-tight text-white md:text-[13px]">
                        {event.liveEnabled ? "Direct : " : ""}
                        {eventWhen(event.startsAt)}
                      </p>
                    </div>
                  </div>
                </Link>
              );
            })}
          </EventCarousel>
        </section>
      ) : null}
      {/* Boutiques, restaurants, pharmacies… : l'annuaire des Business. */}
      <BusinessEntries />
      <GrowthFeedFormats
        variant="discover"
        // Partenaire de livraison : il regarde, sans défi à relever.
        pinChallenges={!partner}
        playback={{
          clipMs: appConfig.clipMs,
          soundFor,
          focused: (key) => soundOn(key),
          onVisible: onTileVisible,
          onActivateSound: onTileActivate,
          onPlaybackEnded: playNext,
          onSoundChange: (key, next) => {
            setAudioOff(next.muted);
            if (next.muted) {
              disableFeedSound();
              if (userPinned === key) {
                setUserPinned(null);
                unpinFeedAudio();
              }
            } else {
              enableFeedSound(false);
              setUserPinned(key);
              requestFeedAudioFocus(key);
            }
            setSoundById((prev) => applyExclusiveVideoSound(prev, key, next));
          },
        }}
      />
      {(surface?.lives?.filter((row) => row.status !== "ENDED")?.length ?? 0) >
      0 ? (
        <section className="mb-6">
          <h2 className="mb-3.5 font-heading text-[1.05rem] font-bold tracking-tight">
            Lives shopping
          </h2>
          <HScroll className="gap-2.5">
            {surface!
              .lives!.filter((row) => row.status !== "ENDED")
              .slice(0, 12)
              .map((live) => {
                const cover =
                  mediaCoverUrl(live.product?.images ?? []) ||
                  live.shop?.logoUrl ||
                  live.user?.image ||
                  "";
                const host =
                  live.hostLabel ||
                  (live.shop?.name && live.user?.name
                    ? `${live.shop.name} · ${live.user.name}`
                    : live.shop?.name || live.user?.name || "Créateur");
                return (
                  <Link
                    key={live.id}
                    href={`/live/${live.id}`}
                    className="w-44 shrink-0 overflow-hidden rounded-2xl border border-border bg-surface no-underline"
                  >
                    <div
                      className="relative aspect-[3/4] bg-cover bg-center bg-[#16161f]"
                      style={
                        cover ? { backgroundImage: `url(${cover})` } : undefined
                      }
                    >
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                      <span className="absolute left-2 top-2 rounded-full bg-[#e11d48] px-2 py-0.5 text-[10px] font-extrabold text-white">
                        LIVE
                      </span>
                      <div className="absolute inset-x-0 bottom-0 p-2.5">
                        <p className="line-clamp-2 text-sm font-extrabold text-white">
                          {live.title || "Live shopping"}
                        </p>
                        <p className="truncate text-[11px] text-white/70">
                          {host}
                        </p>
                      </div>
                    </div>
                  </Link>
                );
              })}
          </HScroll>
        </section>
      ) : null}

      <section className="mb-6">
        <h2 className="mb-3.5 font-heading text-[1.05rem] font-bold tracking-tight">
          {t("discover.categoriesHeading")}
        </h2>
        <HScroll className="items-start gap-2.5 sm:gap-3 md:justify-between md:overflow-visible md:[mask-image:none]">
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICON[c.id] ?? Sparkles;
            const selected = category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCategory((prev) => (prev === c.id ? null : c.id));
                  void fetch("/api/growth/activity", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ kind: "category" }),
                  });
                }}
                className="flex w-[3.55rem] shrink-0 flex-col items-center gap-1.5 sm:w-[4.25rem]"
              >
                <span
                  className={cn(
                    "grid size-12 place-items-center rounded-full text-white transition duration-200 sm:size-14",
                    c.fill,
                    selected
                      ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
                      : "opacity-90",
                  )}
                >
                  <Icon
                    className="size-5 sm:size-[1.35rem]"
                    strokeWidth={1.75}
                  />
                </span>
                <span
                  className={cn(
                    "text-center text-[11px] font-medium leading-tight",
                    selected ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {t(`categories.${c.id}` as MessagePath)}
                </span>
              </button>
            );
          })}
        </HScroll>
      </section>

      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-1.5 font-heading text-[1.05rem] font-bold tracking-tight">
          <MapPin className="size-4 text-primary" />
          {t("discover.trendsHeading")}
        </h2>
        <Link
          href="#discover-results"
          className="inline-flex items-center text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className="size-5" />
        </Link>
      </div>
      {(featuredEntries.length > 0 ||
        videoEntries.length > 0 ||
        budgetEntries.length > 0 ||
        dealsEntries.length > 0) && (
        <div className="mb-7 space-y-6">
          {featuredEntries.length > 0 ? (
            <section>
              <p className="mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
                {t("discover.featuredHeading")}
              </p>
              <HScroll className="gap-3 pb-1">
                {featuredEntries.map((entry) => (
                  <DiscoverStripCard
                    key={entry.key}
                    cardKey={entry.key}
                    product={entry.product}
                    onBuy={() => setBuyProduct(entry.product)}
                    onVisible={onTileVisible}
                    appClipMs={appConfig.clipMs}
                    sound={soundFor(entry.key)}
                    focused={soundOn(entry.key)}
                    onPlaybackEnded={
                      soundOf(entry.product)
                        ? undefined
                        : () => playNext(entry.key)
                    }
                    onSoundChange={(next) => {
                      setAudioOff(next.muted);
                      if (next.muted) {
                        disableFeedSound();
                        if (userPinned === entry.key) {
                          setUserPinned(null);
                          unpinFeedAudio();
                        }
                      } else {
                        enableFeedSound(false);
                        setUserPinned(entry.key);
                        requestFeedAudioFocus(entry.key);
                      }
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, entry.key, next),
                      );
                    }}
                    buyLabel={t("buy.cta")}
                  />
                ))}
              </HScroll>
            </section>
          ) : null}
          {videoEntries.length > 0 ? (
            <section>
              <p className="mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
                {t("discover.videoHeading")}
              </p>
              <HScroll className="gap-3 pb-1">
                {videoEntries.map((entry) => (
                  <DiscoverStripCard
                    key={entry.key}
                    cardKey={entry.key}
                    product={entry.product}
                    onBuy={() => setBuyProduct(entry.product)}
                    withVideoBadge
                    onVisible={onTileVisible}
                    appClipMs={appConfig.clipMs}
                    sound={soundFor(entry.key)}
                    focused={soundOn(entry.key)}
                    onPlaybackEnded={
                      soundOf(entry.product)
                        ? undefined
                        : () => playNext(entry.key)
                    }
                    onSoundChange={(next) => {
                      setAudioOff(next.muted);
                      if (next.muted) {
                        disableFeedSound();
                        if (userPinned === entry.key) {
                          setUserPinned(null);
                          unpinFeedAudio();
                        }
                      } else {
                        enableFeedSound(false);
                        setUserPinned(entry.key);
                        requestFeedAudioFocus(entry.key);
                      }
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, entry.key, next),
                      );
                    }}
                    buyLabel={t("buy.cta")}
                  />
                ))}
              </HScroll>
            </section>
          ) : null}
          {budgetEntries.length > 0 ? (
            <section>
              <p className="mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
                {t("discover.budgetHeading")}
              </p>
              <HScroll className="gap-3 pb-1">
                {budgetEntries.map((entry) => (
                  <DiscoverStripCard
                    key={entry.key}
                    cardKey={entry.key}
                    product={entry.product}
                    onBuy={() => setBuyProduct(entry.product)}
                    onVisible={onTileVisible}
                    appClipMs={appConfig.clipMs}
                    sound={soundFor(entry.key)}
                    focused={soundOn(entry.key)}
                    onPlaybackEnded={
                      soundOf(entry.product)
                        ? undefined
                        : () => playNext(entry.key)
                    }
                    onSoundChange={(next) => {
                      setAudioOff(next.muted);
                      if (next.muted) {
                        disableFeedSound();
                        if (userPinned === entry.key) {
                          setUserPinned(null);
                          unpinFeedAudio();
                        }
                      } else {
                        enableFeedSound(false);
                        setUserPinned(entry.key);
                        requestFeedAudioFocus(entry.key);
                      }
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, entry.key, next),
                      );
                    }}
                    buyLabel={t("buy.cta")}
                  />
                ))}
              </HScroll>
            </section>
          ) : null}
          {dealsEntries.length > 0 ? (
            <section>
              <p className="mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase">
                {t("discover.dealsHeading")}
              </p>
              <HScroll className="gap-3 pb-1">
                {dealsEntries.map((entry) => (
                  <DiscoverStripCard
                    key={entry.key}
                    cardKey={entry.key}
                    product={entry.product}
                    onBuy={() => setBuyProduct(entry.product)}
                    onVisible={onTileVisible}
                    appClipMs={appConfig.clipMs}
                    sound={soundFor(entry.key)}
                    focused={soundOn(entry.key)}
                    onPlaybackEnded={
                      soundOf(entry.product)
                        ? undefined
                        : () => playNext(entry.key)
                    }
                    onSoundChange={(next) => {
                      setAudioOff(next.muted);
                      if (next.muted) {
                        disableFeedSound();
                        if (userPinned === entry.key) {
                          setUserPinned(null);
                          unpinFeedAudio();
                        }
                      } else {
                        enableFeedSound(false);
                        setUserPinned(entry.key);
                        requestFeedAudioFocus(entry.key);
                      }
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, entry.key, next),
                      );
                    }}
                    buyLabel={t("buy.cta")}
                  />
                ))}
              </HScroll>
            </section>
          ) : null}
        </div>
      )}

      {popularCats.length > 1 ? (
        <section className="mb-7">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-heading text-[1.05rem] font-bold tracking-tight">
              {t("discover.popularHeading")}
            </h2>
            <Link
              href="#discover-results"
              className="inline-flex items-center text-muted-foreground hover:text-foreground"
            >
              <ChevronRight className="size-5" />
            </Link>
          </div>
          <HScroll className="gap-2.5 pb-1">
            {popularCats.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setCategory((prev) => (prev === row.id ? null : row.id));
                  void fetch("/api/growth/activity", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ kind: "category" }),
                  });
                }}
                className="relative h-[5.5rem] w-[7.25rem] shrink-0 overflow-hidden rounded-2xl [transform:translateZ(0)] [isolation:isolate] sm:h-24 sm:w-32"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={row.image}
                  alt=""
                  className="absolute inset-0 size-full object-cover"
                  onError={(e) => {
                    e.currentTarget.style.opacity = "0";
                  }}
                />
                <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                <span className="absolute inset-x-0 bottom-2 text-center text-[12px] font-semibold text-white">
                  {t(`categories.${row.id}` as MessagePath)}
                </span>
              </button>
            ))}
          </HScroll>
        </section>
      ) : null}

      </>
      )}

      {searching && eventHits.length && !products.length ? null : (
      <h2
        id="discover-results"
        className="mb-3.5 font-heading text-[1.05rem] font-bold tracking-tight"
      >
        {t(searching ? "discover.searchHeading" : "discover.resultsHeading")}
      </h2>
      )}
      <div className="discover-results-list">
        {resultRows.map((row) => {
          if (row.kind === "challenge") {
            // Partenaire de livraison : pas de défi à rejoindre.
            if (partner) return null;
            const delay = entrance?.get(row.key);
            return (
              <div
                key={row.key}
                className={cn(
                  "discover-result-snap discover-challenge-item flex flex-col justify-center bg-[#0e0e16] px-3 md:bg-transparent md:px-0",
                  delay != null && "ss-enter",
                )}
                style={delay != null ? { animationDelay: `${delay}ms` } : undefined}
              >
                <ChallengeCard
                  challenge={row.challenge}
                  template={row.template}
                  busy={busyId === row.challenge.id}
                  onJoin={() => void joinChallenge(row.challenge.id)}
                  size="feed"
                  className="w-full"
                />
              </div>
            );
          }
          const entry = row.item;
          const p = entry.product;
          const cardKey = entry.key;
          const audio = hasAudio(p);
          const focused = soundOn(cardKey);
          return (
            <DiscoverTile
              key={cardKey}
              id={cardKey}
              enterDelay={entrance?.get(row.key)}
              onVisible={onTileVisible}
              soundOn={!soundFor(cardKey).muted}
            >
              <ProductImageCarousel
                images={cardMediaUrls(p, appConfig.maxImages)}
                fit="cover"
                overlay
                className="absolute inset-0"
                showDots={false}
                intervalMs={3500}
                muted={mediaSound(cardKey).muted}
                volume={mediaSound(cardKey).volume}
                hasSoundtrack={Boolean(soundOf(p))}
                clipMs={soundOf(p) ? appConfig.clipMs : undefined}
                motions={p.imageMotions}

                montage={p.montage}

                montageLogoUrl={p.shop?.logoUrl ?? null}
                audioKey={audio ? cardKey : undefined}
                forcePlay={focused}
                loop={userPinned === cardKey}
                onActivateSound={() => setBuyProduct(p)}
                onPlaybackEnded={
                  soundOf(p) ? undefined : () => playNext(cardKey)
                }
              />
              {soundOf(p) ? (
                <FeedSoundtrackPlayer
                  audioUrl={soundOf(p)!}
                  startMs={p.soundtrackStartMs}
                  sound={mediaSound(cardKey)}
                  active={focused}
                  loop={userPinned === cardKey}
                  onCycleEnd={() => playNext(cardKey)}
                />
              ) : null}
              {p.status === "SOLD" || (p.quantity ?? 1) <= 0 ? (
                <div className="absolute top-3 left-3 z-20 rounded-md bg-red-600/90 px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide text-white sm:top-2 sm:left-2">
                  Rupture · plus en stock
                </div>
              ) : null}
              {audio ? (
                <div className="absolute top-3 right-3 z-20 sm:top-2 sm:right-2">
                  <VideoSoundButton
                    images={p.images}
                    hasSoundtrack={Boolean(soundOf(p))}
                    sound={soundFor(cardKey)}
                    onChange={(next) => {
                      setAudioOff(next.muted);
                      if (next.muted) {
                        disableFeedSound();
                        if (userPinned === cardKey) {
                          setUserPinned(null);
                          unpinFeedAudio();
                        }
                      } else {
                        enableFeedSound(false);
                        setUserPinned(cardKey);
                        requestFeedAudioFocus(cardKey);
                      }
                      setSoundById((prev) =>
                        applyExclusiveVideoSound(prev, cardKey, next),
                      );
                    }}
                  />
                </div>
              ) : null}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/35 to-transparent px-3.5 pb-4 pt-16 sm:p-3">
                <DiscoverCardInfo
                  product={p}
                  onOpen={() => setBuyProduct(p)}
                  buyLabel={t("buy.cta")}
                  viewsLabel={t("discover.views")}
                  locale={locale}
                  showTitle
                />
              </div>
            </DiscoverTile>
          );
        })}
      </div>
      {feed.hasMore ? (
        <FeedLoadSentinel
          onVisible={feed.loadMore}
          rootSelector=".app-main"
          resumeKey={`${products.length}:${feed.loadingMore ? 1 : 0}`}
        />
      ) : null}
      {feed.loadingMore ? (
        <ProductGridSkeleton count={3} className="py-4" />
      ) : null}
      {feed.loading && products.length === 0 ? (
        <ProductGridSkeleton count={6} className="py-2" />
      ) : null}
      {products.length === 0 && !feed.loading && !eventHits.length && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {t("discover.emptyResults")}
        </p>
      )}
      <BuyProductSheet
        product={
          buyProduct?.shop
            ? {
                id: buyProduct.id,
                title: buyProduct.title,
                priceCents: buyProduct.priceCents,
                currency: buyProduct.currency,
                images: buyProduct.images,
                quantity: buyProduct.quantity,
                colors: buyProduct.colors ?? [],
                sizes: buyProduct.sizes ?? [],
                shop: buyProduct.shop,
              }
            : null
        }
        open={Boolean(buyProduct)}
        onOpenChange={(open) => {
          if (!open) setBuyProduct(null);
        }}
      />
    </div>
  );
}

function DiscoverStripCard({
  cardKey,
  product,
  onBuy,
  onVisible,
  withVideoBadge = false,
  appClipMs,
  sound,
  focused,
  onPlaybackEnded,
  onSoundChange,
  buyLabel,
}: {
  cardKey: string;
  product: Product;
  onBuy: () => void;
  onVisible: (id: string, visible: boolean) => void;
  withVideoBadge?: boolean;
  appClipMs: number;
  sound: VideoSoundState;
  focused: boolean;
  onPlaybackEnded?: () => void;
  onSoundChange: (next: VideoSoundState) => void;
  buyLabel: string;
}) {
  const audio = hasAudio(product);
  const ref = useRef<HTMLElement>(null);
  const media = cardMediaUrls(product);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.querySelector(".app-main");
    const io = new IntersectionObserver(
      ([entry]) => {
        onVisible(cardKey, (entry?.intersectionRatio ?? 0) >= 0.08);
      },
      {
        root,
        rootMargin: "120px 0px 80px 0px",
        threshold: [0, 0.08, 0.2, 0.35, 0.6, 1],
      },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      onVisible(cardKey, false);
    };
  }, [cardKey, onVisible]);

  const { t, locale } = useI18n();
  const duration = clipLabel(product.soundtrack?.durationMs);
  return (
    <article
      ref={ref}
      data-feed-card
      data-audio-key={cardKey}
      {...(!sound.muted ? { "data-feed-sound-on": "1" } : {})}
      className="relative w-[67vw] max-w-[270px] shrink-0 overflow-hidden rounded-[1.55rem] bg-[#17171c] [transform:translateZ(0)] [isolation:isolate] sm:w-[clamp(190px,18vw,270px)]"
    >
      <div className="relative h-[330px] overflow-hidden bg-[#1a1a22] sm:h-[clamp(280px,29vw,410px)]">
        {/* Pas de <a> autour de la vidéo — sinon certains médias restent noirs */}
        <ProductImageCarousel
          images={media}
          fit="cover"
          className="absolute inset-0"
          showDots={false}
          intervalMs={audio ? 3500 : 0}
          muted={sound.muted}
          volume={sound.volume}
          hasSoundtrack={Boolean(soundOf(product))}
          clipMs={soundOf(product) ? appClipMs : undefined}
          audioKey={audio ? cardKey : undefined}
          forcePlay={focused}
          onActivateSound={onBuy}
          onPlaybackEnded={onPlaybackEnded}
        />
        {soundOf(product) ? (
          <FeedSoundtrackPlayer
            audioUrl={soundOf(product)!}
            startMs={product.soundtrackStartMs}
            sound={sound}
            active={focused}
            onCycleEnd={onPlaybackEnded}
          />
        ) : null}
        {duration || withVideoBadge ? (
          <span className="pointer-events-none absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
            <Play className="size-2.5 fill-white" />
            {duration ?? "Video"}
          </span>
        ) : null}
        {audio ? (
          <div className="absolute top-2.5 right-2.5 z-20">
            <VideoSoundButton
              images={product.images}
              hasSoundtrack={Boolean(soundOf(product))}
              sound={sound}
              onChange={onSoundChange}
            />
          </div>
        ) : null}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/30 to-transparent px-2.5 pb-2.5 pt-14">
          <DiscoverCardInfo
            product={product}
            onOpen={onBuy}
            buyLabel={buyLabel}
            viewsLabel={t("discover.views")}
            locale={locale}
          />
        </div>
      </div>
    </article>
  );
}

function DiscoverTile({
  id,
  onVisible,
  soundOn = false,
  enterDelay,
  children,
}: {
  id: string;
  /** Délai de cascade (ms) pendant l'entrée ; absent = pas d'animation. */
  enterDelay?: number;
  onVisible: (id: string, visible: boolean) => void;
  soundOn?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.querySelector(".app-main");
    const io = new IntersectionObserver(
      ([entry]) => {
        onVisible(id, (entry?.intersectionRatio ?? 0) >= 0.08);
      },
      {
        root,
        rootMargin: "120px 0px 80px 0px",
        threshold: [0, 0.08, 0.2, 0.35, 0.6, 1],
      },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      onVisible(id, false);
    };
  }, [id, onVisible]);

  return (
    <article
      ref={ref}
      data-feed-card
      data-audio-key={id}
      {...(soundOn ? { "data-feed-sound-on": "1" } : {})}
      className={cn(
        "discover-result-snap group relative overflow-hidden bg-[#121218] [touch-action:pan-y]",
        enterDelay != null && "ss-enter",
      )}
      style={enterDelay != null ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      {children}
    </article>
  );
}

function isSoldOut(p: Product) {
  return p.status === "SOLD" || (p.quantity ?? 1) <= 0;
}

/** Bas de carte : titre + vendeur, puis prix et « Acheter » sur la même ligne.
 *  Tout le bloc ouvre la fiche (voir · acheter · discuter · réserver). */
function DiscoverCardInfo({
  product,
  onOpen,
  buyLabel,
  viewsLabel,
  locale,
  showTitle = false,
}: {
  product: Product;
  onOpen: () => void;
  buyLabel: string;
  viewsLabel: string;
  locale: UserLocale;
  showTitle?: boolean;
}) {
  const likes = product.likesCount ?? 0;
  const soldOut = isSoldOut(product);
  const partner = usePartnerAccount();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="pointer-events-auto block cursor-pointer"
    >
      {showTitle ? (
        <p className="mb-1.5 line-clamp-2 text-[15px] font-extrabold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] sm:text-[13px]">
          {product.title}
        </p>
      ) : null}
      {product.sponsored ? (
        <SponsoredMark productId={product.id} boost={product.boost} className="mb-1.5" />
      ) : null}
      <SellerMeta
        name={product.shop?.name ?? product.title}
        image={product.shop?.logoUrl ?? null}
        views={product.viewsCount || likes}
        locale={locale}
        viewsLabel={viewsLabel}
        likes={likes}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="min-w-0 truncate">
          <ProductPriceTag
            size="sm"
            priceCents={product.priceCents}
            currency={product.currency}
            compareAtCents={product.compareAtCents}
            promoPercent={product.promoPercent}
          />
        </div>
        {soldOut ? (
          <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold text-white/80">
            Épuisé
          </span>
        ) : product.shop && !partner ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-bold text-white transition active:scale-95"
          >
            <ShoppingBag className="size-3" strokeWidth={2.4} />
            {buyLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
