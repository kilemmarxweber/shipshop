"use client";

/**
 * « Les articles les plus recherchés » : le marché de la demande, sous le
 * formulaire « Je cherche ». Deux nombres, jamais mélangés : les demandes
 * publiées pour l'article, et les personnes intéressées (« Moi aussi »).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Loader2, Megaphone, Plus, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { useCities } from "@/components/city-select";
import { HScroll } from "@/components/h-scroll";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { MediaThumb } from "@/components/media-thumb";
import { Skeleton } from "@/components/motion/skeleton";
import { authClient } from "@/lib/auth-client";
import { CATEGORIES } from "@/lib/categories";
import { fetchJson } from "@/lib/fetch-json";
import { PUBLIC_PAGE_SIZE } from "@/lib/list-cursor";
import { staggerDelay } from "@/lib/motion";
import { formatAgo } from "@/lib/shop-users-client";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { cn, formatMoney } from "@/lib/utils";
import { clearWantedCaches, WANTED_MARKET_CACHE_KEY } from "@/lib/wanted-list-events";
import type { MarketItem as ServerItem } from "@/lib/wanted-market.server";

type MarketItem = Omit<ServerItem, "createdAt"> & { createdAt: string };
type Sort = "popular" | "recent";

const REFRESH_MS = 60_000;
const CHIP = "shrink-0 cursor-pointer rounded-full border px-3 py-1.5 text-xs font-bold whitespace-nowrap";
const CHIP_ON = "border-trust/35 bg-trust/15 text-trust";
const CHIP_OFF = "border-border bg-card text-muted-foreground";
const SELECT =
  "min-h-9 min-w-0 flex-1 cursor-pointer rounded-full border border-border bg-card px-3 text-xs font-bold text-foreground";

const plural = (n: number) => (n > 1 ? "s" : "");

function budgetText(item: MarketItem, sort: Sort) {
  const { budgetMinCents: min, budgetMaxCents: max } = item;
  if (sort === "popular" && min !== null && max !== null && min < max) {
    return `Budget ${formatMoney(min, item.currency)} à ${formatMoney(max, item.currency)}`;
  }
  return `Budget max ${formatMoney(item.budgetCents, item.currency)}`;
}

function MarketCard({
  item,
  index,
  sort,
  busy,
  onInterest,
}: {
  item: MarketItem;
  index: number;
  sort: Sort;
  busy: boolean;
  onInterest: () => void;
}) {
  const { t } = useI18n();
  return (
    <li
      className="ss-enter relative flex gap-3 rounded-[22px] border border-border bg-card p-3.5 transition-colors hover:border-trust/40"
      style={{ animationDelay: `${staggerDelay(index % PUBLIC_PAGE_SIZE)}ms` }}
    >
      <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-muted">
        {item.image ? (
          <MediaThumb src={item.image} className="size-full object-cover" />
        ) : (
          <Search aria-hidden className="size-6 text-muted-foreground" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start gap-2">
          <h3 className="line-clamp-2 min-w-0 flex-1 text-[15.5px] leading-5 font-bold">
            {/* Toute la carte ouvre la demande ; « Moi aussi » reste au-dessus. */}
            <Link href={`/wanted/${item.id}`} className="no-underline after:absolute after:inset-0 after:rounded-[22px]">
              {item.title}
            </Link>
          </h3>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
            {item.condition === "USED" ? "Occasion" : "Neuf"}
          </span>
        </div>
        {item.description ? (
          <p className="line-clamp-1 text-[13px] leading-[18px] text-muted-foreground">{item.description}</p>
        ) : null}
        <p className="text-[13px] font-semibold text-trust">
          {budgetText(item, sort)}
          {item.quantity ? ` · Qté ${item.quantity}` : ""}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {t(`categories.${item.category}` as MessagePath)} · {item.commune ? `${item.commune}, ` : ""}
          {item.city} · {formatAgo(item.createdAt)}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-bold">
          <span className="inline-flex items-center gap-1">
            <Megaphone aria-hidden className="size-3.5 text-[#FF5A1F]" />
            {item.requestCount} demande{plural(item.requestCount)}
          </span>
          {item.interestCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Users aria-hidden className="size-3.5" />
              {item.interestCount} intéressé{plural(item.interestCount)}
            </span>
          ) : null}
          {item.mine ? (
            <span className="ml-auto rounded-full bg-trust/15 px-2.5 py-1 text-trust">Tu le cherches</span>
          ) : (
            <button
              type="button"
              disabled={busy}
              aria-pressed={item.interested}
              onClick={onInterest}
              className={cn(
                "relative z-10 ml-auto inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-3 transition-colors",
                item.interested ? CHIP_ON : "border-border bg-muted text-foreground hover:border-trust/40",
              )}
            >
              {item.interested ? <Check aria-hidden className="size-3.5" /> : <Plus aria-hidden className="size-3.5" />}
              Moi aussi
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export function WantedMarket() {
  const router = useRouter();
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const myId = session?.user.id ?? "";
  const [sort, setSort] = useState<Sort>("popular");
  const [category, setCategory] = useState("");
  const [condition, setCondition] = useState("");
  const [city, setCity] = useState("");
  const [activity, setActivity] = useState(false);
  const [seller, setSeller] = useState(false);
  const { cities } = useCities();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const filters = new URLSearchParams({ sort, limit: String(PUBLIC_PAGE_SIZE) });
  if (category) filters.set("category", category);
  if (condition) filters.set("condition", condition);
  if (city) filters.set("city", city);
  if (activity && myId) filters.set("activity", "1");
  const key = `${myId || "guest"}:${filters}`;
  const filtered = Boolean(category || condition || city || activity);

  const feed = usePaginatedList<MarketItem>({
    cacheKey: `${WANTED_MARKET_CACHE_KEY}:${key}`,
    resetGroup: key,
    deps: [],
    buildUrl: (cursor) => {
      const params = new URLSearchParams(filters);
      if (cursor) params.set("cursor", cursor);
      return `/api/wanted?${params}`;
    },
    extract: (json) => {
      const data = json as {
        requests?: MarketItem[];
        nextCursor?: string | null;
        seller?: boolean;
      };
      setFailed(!data.requests);
      if (data.seller !== undefined) setSeller(data.seller);
      return { items: data.requests ?? [], nextCursor: data.nextCursor ?? null };
    },
  });
  const { items, setItems, loading, loadingMore, hasMore, loadMore, reload } = feed;

  // Une seule page à l'écran : elle suit le marché. Au-delà, rien ne bouge
  // sous le doigt et les pages déjà chargées restent.
  const onePage = items.length <= PUBLIC_PAGE_SIZE;
  useEffect(() => {
    if (!onePage) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [onePage, reload]);

  async function toggleInterest(item: MarketItem) {
    if (!session) {
      router.push("/auth/login");
      return;
    }
    const on = !item.interested;
    const show = (next: { interested: boolean; interestCount: number; requestCount: number }) =>
      setItems((rows) => rows.map((row) => (row.needId === item.needId ? { ...row, ...next } : row)));
    setBusyId(item.id);
    show({
      interested: on,
      interestCount: Math.max(0, item.interestCount + (on ? 1 : -1)),
      requestCount: item.requestCount,
    });
    const { res, data } = await fetchJson<{
      interested: boolean;
      interestCount: number;
      requestCount: number;
      error?: string;
    }>(`/api/wanted/${item.id}/interest`, { method: on ? "POST" : "DELETE" });
    setBusyId(null);
    // Les autres filtres gardés en mémoire portent l'ancien nombre.
    clearWantedCaches();
    if (!res.ok || !data) {
      show(item);
      toast.error(data?.error ?? "Impossible d’enregistrer ton intérêt");
      return;
    }
    show({ interested: data.interested, interestCount: data.interestCount, requestCount: data.requestCount });
  }

  function resetFilters() {
    setCategory("");
    setCondition("");
    setCity("");
    setActivity(false);
  }

  return (
    <section aria-labelledby="wanted-market-title" className="flex flex-col gap-3">
      <div>
        <h2 id="wanted-market-title" className="pt-1 text-[17px] font-extrabold">
          Les articles les plus recherchés
        </h2>
        <p className="text-[13px] leading-[18px] font-medium text-muted-foreground">
          Touche « Moi aussi » si tu cherches le même article. Tu vends ? Ouvre la demande et envoie ton offre.
        </p>
      </div>

      <div role="group" aria-label="Classement" className="grid grid-cols-2 gap-1 rounded-full border border-border bg-card p-1">
        {(
          [
            ["popular", "Populaires"],
            ["recent", "Récentes"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={sort === value}
            onClick={() => setSort(value)}
            className={cn(
              "min-h-9 cursor-pointer rounded-full text-[13px] font-extrabold transition-colors",
              sort === value ? "bg-trust/15 text-trust" : "text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <HScroll className="gap-2" aria-label="Catégories">
        {seller ? (
          <button
            type="button"
            aria-pressed={activity}
            onClick={() => {
              setActivity((on) => !on);
              setCategory("");
            }}
            className={cn(CHIP, activity ? CHIP_ON : CHIP_OFF)}
          >
            Mon activité
          </button>
        ) : null}
        <button
          type="button"
          aria-pressed={!category && !activity}
          onClick={() => {
            setCategory("");
            setActivity(false);
          }}
          className={cn(CHIP, !category && !activity ? CHIP_ON : CHIP_OFF)}
        >
          Toutes
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={category === c.id}
            onClick={() => {
              setCategory(category === c.id ? "" : c.id);
              setActivity(false);
            }}
            className={cn(CHIP, category === c.id ? CHIP_ON : CHIP_OFF)}
          >
            {t(`categories.${c.id}` as MessagePath)}
          </button>
        ))}
      </HScroll>

      <div className="flex gap-2">
        <select
          aria-label="État"
          value={condition}
          onChange={(e) => setCondition(e.target.value)}
          className={SELECT}
        >
          <option value="">Neuf et occasion</option>
          <option value="NEW_SHOP">Neuf</option>
          <option value="USED">Occasion</option>
        </select>
        <select aria-label="Ville" value={city} onChange={(e) => setCity(e.target.value)} className={SELECT}>
          <option value="">Toutes les villes</option>
          {cities.map((row) => (
            <option key={row.id} value={row.name}>
              {row.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div role="status" aria-label="Chargement" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-32 rounded-[22px]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[22px] border border-border bg-card px-5 py-7 text-center">
          <Search aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-[15.5px] font-bold">
            {failed ? "Demandes indisponibles" : filtered ? "Aucune demande avec ces filtres" : "Aucune demande pour l’instant"}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {failed
              ? "Vérifie ta connexion, puis réessaie."
              : filtered
                ? "Essaie une autre catégorie ou une autre ville."
                : "Publie ton besoin : il apparaîtra ici pour les vendeurs."}
          </p>
          {failed || filtered ? (
            <button
              type="button"
              onClick={failed ? reload : resetFilters}
              className="mt-1 min-h-10 cursor-pointer rounded-full border border-border bg-muted px-4 text-[13px] font-bold"
            >
              {failed ? "Réessayer" : "Effacer les filtres"}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {items.map((item, index) => (
              <MarketCard
                key={item.id}
                item={item}
                index={index}
                sort={sort}
                busy={busyId === item.id}
                onInterest={() => void toggleInterest(item)}
              />
            ))}
          </ul>
          {hasMore ? (
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="mx-auto inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-5 text-sm font-bold disabled:opacity-70"
            >
              {loadingMore ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              Voir plus
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
