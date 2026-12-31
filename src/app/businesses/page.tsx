"use client";

import { Clock, LocateFixed, MapPin, Search, ShieldCheck, Truck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { ENTRY_LOOK } from "@/components/business-entries";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCurrentGeoCoords } from "@/lib/browser-geolocation";
import { CATEGORIES } from "@/lib/categories";
import { fetchJson } from "@/lib/fetch-json";
import { distanceLabel, MARKET_ENTRIES, type MarketEntryId } from "@/lib/marketplace/directory";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

type Card = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  type: { id: string; label: string } | null;
  entry: MarketEntryId;
  verified: boolean;
  city: { id: string; name: string } | null;
  commune: string | null;
  quartier: string | null;
  km: number | null;
  openNow: boolean | null;
  delivery: boolean;
  productsCount: number;
  fromUsdCents: number | null;
  previews: { productId: string; image: string }[];
};
type Facets = {
  entries: { id: MarketEntryId; label: string; count: number }[];
  types: { id: string; label: string; count: number }[];
  cities: { id: string; name: string; count: number }[];
  communes: { name: string; count: number }[];
};
type Page = { businesses: Card[]; total: number; nextPage: number | null; truncated?: boolean; facets?: Facets };

/** Fourchettes de prix (centimes USD) : « au moins un article dans la fourchette ». */
const PRICES = [
  { id: "", label: "Tous les prix" },
  { id: "0-500", label: "Moins de 5 $" },
  { id: "500-2000", label: "5 à 20 $" },
  { id: "2000-5000", label: "20 à 50 $" },
  { id: "5000-", label: "Plus de 50 $" },
];
const RADII = ["2", "5", "10", "25"];
/** Filtres repris dans l'adresse (lien partageable). */
const KEYS = ["entry", "type", "category", "city", "commune", "q", "price", "open", "delivery", "sort", "radiusKm"] as const;
type Filters = Partial<Record<(typeof KEYS)[number], string>>;

function apiQuery(filters: Filters, near: { lat: number; lng: number } | null, page: number) {
  const params = new URLSearchParams({ limit: "18", page: String(page) });
  for (const key of KEYS) {
    const value = filters[key];
    if (!value || key === "price" || key === "radiusKm") continue;
    params.set(key, value);
  }
  const [min, max] = (filters.price ?? "").split("-");
  if (min) params.set("minPrice", min);
  if (max) params.set("maxPrice", max);
  if (near) {
    params.set("lat", near.lat.toFixed(4));
    params.set("lng", near.lng.toFixed(4));
    params.set("radiusKm", filters.radiusKm || "10");
  }
  if (page === 0) params.set("facets", "1");
  return params.toString();
}

function BusinessesInner() {
  usePageBack({ fallbackHref: "/discover" });
  const searchParams = useSearchParams();
  const filters = useMemo(() => {
    const out: Filters = {};
    for (const key of KEYS) {
      const value = searchParams.get(key);
      if (value) out[key] = value;
    }
    return out;
  }, [searchParams]);
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [text, setText] = useState(filters.q ?? "");
  const key = apiQuery(filters, near, 0);
  const [result, setResult] = useState<{ key: string; page: Page; items: Card[]; facets?: Facets } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchJson<Page & { error?: string }>(`/api/marketplace/businesses?${key}`).then(({ res, data }) => {
      if (!alive) return;
      if (!res.ok || !data) {
        setError({ key, message: data?.error ?? "Annuaire indisponible" });
        return;
      }
      setError(null);
      setResult({ key, page: data, items: data.businesses, facets: data.facets });
    });
    return () => {
      alive = false;
    };
  }, [key]);

  // Recherche : appliquée après une courte pause de frappe.
  useEffect(() => {
    if (text.trim() === (filters.q ?? "")) return;
    const timer = setTimeout(() => set({ q: text.trim() || undefined }), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  function set(change: Filters) {
    // Part de l'adresse actuelle (pas du dernier rendu) : deux filtres touchés
    // coup sur coup ne s'écrasent pas.
    const current = new URLSearchParams(window.location.search);
    const next: Filters = {};
    for (const k of KEYS) next[k] = current.get(k) ?? undefined;
    Object.assign(next, change);
    if ("entry" in change) delete next.type;
    if ("city" in change) delete next.commune;
    const params = new URLSearchParams();
    for (const k of KEYS) if (next[k]) params.set(k, next[k]!);
    // Sans aller-retour serveur : useSearchParams suit tout de suite.
    window.history.replaceState(null, "", params.size ? `/businesses?${params}` : "/businesses");
  }

  async function locate() {
    if (near) {
      setNear(null);
      if (filters.sort === "near") set({ sort: undefined });
      return;
    }
    setLocating(true);
    try {
      const coords = await getCurrentGeoCoords();
      setNear({ lat: coords.latitude, lng: coords.longitude });
    } catch {
      toast.error("Position introuvable : autorise la localisation dans le navigateur");
    } finally {
      setLocating(false);
    }
  }

  async function loadMore() {
    if (!result?.page.nextPage) return;
    setMore(true);
    const { res, data } = await fetchJson<Page>(`/api/marketplace/businesses?${apiQuery(filters, near, result.page.nextPage)}`);
    setMore(false);
    if (!res.ok || !data) {
      toast.error("Impossible de charger la suite");
      return;
    }
    setResult((prev) => (prev && prev.key === key ? { ...prev, page: data, items: [...prev.items, ...data.businesses] } : prev));
  }

  const loading = !result || result.key !== key;
  const facets = result?.facets;
  const count = (id: MarketEntryId) => facets?.entries.find((entry) => entry.id === id)?.count;
  const select = "h-10 rounded-xl border border-field-border bg-field px-3 text-sm font-semibold";

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl px-4 pb-10 pt-3 md:px-8">
      <h1 className="font-heading text-[1.75rem] font-extrabold tracking-tight">Business</h1>
      <p className="mb-4 text-sm text-muted-foreground">Boutiques, restaurants, pharmacies… près de chez toi.</p>

      <div className="mb-4 flex h-12 items-center gap-2 rounded-full border border-field-border bg-field px-4">
        <Search className="size-5 text-muted-foreground" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Nom, activité (pharmacie, pizzeria…)"
          className="h-full border-0 bg-transparent px-0 text-base shadow-none focus-visible:ring-0"
        />
      </div>

      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => set({ entry: undefined })}
          className={cn(
            "shrink-0 rounded-full border px-3.5 py-2 text-xs font-bold",
            !filters.entry ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface",
          )}
        >
          Tous
        </button>
        {MARKET_ENTRIES.map((entry) => {
          const look = ENTRY_LOOK[entry.id];
          const Icon = look.icon;
          const on = filters.entry === entry.id;
          const n = count(entry.id);
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => set({ entry: on ? undefined : entry.id })}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface",
              )}
            >
              <Icon aria-hidden className="size-4" style={on ? undefined : { color: look.color }} />
              {entry.label}
              {n !== undefined ? <span className={on ? "opacity-80" : "text-muted-foreground"}>{n}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <select aria-label="Ville" value={filters.city ?? ""} onChange={(e) => set({ city: e.target.value || undefined })} className={select}>
          <option value="">Toutes les villes</option>
          {facets?.cities.map((city) => (
            <option key={city.id} value={city.id}>
              {city.name} ({city.count})
            </option>
          ))}
        </select>
        {filters.city && facets?.communes.length ? (
          <select
            aria-label="Commune"
            value={filters.commune ?? ""}
            onChange={(e) => set({ commune: e.target.value || undefined })}
            className={select}
          >
            <option value="">Toutes les communes</option>
            {facets.communes.map((commune) => (
              <option key={commune.name} value={commune.name}>
                {commune.name} ({commune.count})
              </option>
            ))}
          </select>
        ) : null}
        {facets?.types.length ? (
          <select aria-label="Type de Business" value={filters.type ?? ""} onChange={(e) => set({ type: e.target.value || undefined })} className={select}>
            <option value="">Tous les types</option>
            {facets.types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label} ({type.count})
              </option>
            ))}
          </select>
        ) : null}
        <select
          aria-label="Catégorie d’articles"
          value={filters.category ?? ""}
          onChange={(e) => set({ category: e.target.value || undefined })}
          className={select}
        >
          <option value="">Tous les articles</option>
          {CATEGORIES.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </select>
        <select aria-label="Prix" value={filters.price ?? ""} onChange={(e) => set({ price: e.target.value || undefined })} className={select}>
          {PRICES.map((price) => (
            <option key={price.id} value={price.id}>
              {price.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => set({ open: filters.open ? undefined : "1" })}
          className={cn(select, "flex items-center gap-1.5", filters.open && "border-primary text-primary")}
          aria-pressed={Boolean(filters.open)}
        >
          <Clock aria-hidden className="size-4" /> Ouvert maintenant
        </button>
        <button
          type="button"
          onClick={() => set({ delivery: filters.delivery ? undefined : "1" })}
          className={cn(select, "flex items-center gap-1.5", filters.delivery && "border-primary text-primary")}
          aria-pressed={Boolean(filters.delivery)}
        >
          <Truck aria-hidden className="size-4" /> Livraison
        </button>
        <button
          type="button"
          onClick={() => void locate()}
          disabled={locating}
          className={cn(select, "flex items-center gap-1.5", near && "border-primary text-primary")}
          aria-pressed={Boolean(near)}
        >
          <LocateFixed aria-hidden className="size-4" /> {locating ? "Localisation…" : "Près de moi"}
        </button>
        {near ? (
          <select aria-label="Rayon" value={filters.radiusKm ?? "10"} onChange={(e) => set({ radiusKm: e.target.value })} className={select}>
            {RADII.map((radius) => (
              <option key={radius} value={radius}>
                {radius} km
              </option>
            ))}
          </select>
        ) : null}
        <select aria-label="Trier" value={filters.sort ?? (near ? "near" : "popular")} onChange={(e) => set({ sort: e.target.value })} className={select}>
          {near ? <option value="near">Les plus proches</option> : null}
          <option value="popular">Les plus populaires</option>
          <option value="recent">Les nouveaux</option>
        </select>
      </div>

      {error && error.key === key ? (
        <p className="py-12 text-center text-sm text-muted-foreground">{error.message}</p>
      ) : loading ? (
        <PageLoader />
      ) : result.items.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-sm font-semibold">Aucun Business ne correspond.</p>
          <p className="text-xs text-muted-foreground">Retire un filtre ou élargis le rayon.</p>
        </div>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            {result.page.total} Business{result.page.truncated ? " (affine la recherche pour tout voir)" : ""}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {result.items.map((card) => (
              <BusinessCard key={card.id} card={card} />
            ))}
          </div>
          {result.page.nextPage != null ? (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" className="rounded-xl" disabled={more} onClick={() => void loadMore()}>
                {more ? "Chargement…" : "Voir plus"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function BusinessCard({ card }: { card: Card }) {
  const look = ENTRY_LOOK[card.entry];
  const Icon = look.icon;
  const cover = card.coverUrl ?? card.previews[0]?.image ?? null;
  const place = [card.quartier, card.commune, card.city?.name].filter(Boolean).join(" · ");
  return (
    <Link href={`/shop/${card.slug}`} className="overflow-hidden rounded-2xl border border-border bg-surface no-underline">
      <div className="relative flex h-28 gap-0.5 bg-muted">
        {cover ? (
          <div className="flex-[2] bg-cover bg-center" style={{ backgroundImage: `url(${cover})` }} />
        ) : (
          <div className="flex flex-[2] items-center justify-center" style={{ color: look.color }}>
            <Icon aria-hidden className="size-8" />
          </div>
        )}
        {card.previews.slice(card.coverUrl ? 0 : 1, card.coverUrl ? 2 : 3).map((preview) => (
          <div key={preview.productId} className="flex-1 bg-cover bg-center" style={{ backgroundImage: `url(${preview.image})` }} />
        ))}
      </div>
      <div className="flex gap-3 p-3">
        <div
          className="relative -mt-8 size-12 shrink-0 rounded-full border-2 border-surface bg-muted bg-cover bg-center"
          style={card.logoUrl ? { backgroundImage: `url(${card.logoUrl})` } : undefined}
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="break-words text-sm font-bold text-foreground">{card.name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span style={{ color: look.color }} className="font-semibold">
              {card.type?.label ?? MARKET_ENTRIES.find((entry) => entry.id === card.entry)?.label}
            </span>
            {card.verified ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                <ShieldCheck aria-hidden className="size-3.5" /> Vérifiée
              </span>
            ) : null}
          </p>
          {place || card.km != null ? (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {[place, card.km != null ? distanceLabel(card.km) : null].filter(Boolean).join(" · ")}
              </span>
            </p>
          ) : null}
          <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
            {card.openNow === true ? <span className="font-semibold text-emerald-600 dark:text-emerald-400">Ouvert</span> : null}
            {card.openNow === false ? <span className="font-semibold text-muted-foreground">Fermé</span> : null}
            <span className="text-muted-foreground">{card.delivery ? "Livraison ou retrait" : "Retrait en boutique"}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {card.productsCount} article{card.productsCount > 1 ? "s" : ""}
            {card.fromUsdCents != null ? ` · dès ${formatMoney(card.fromUsdCents, "USD")}` : ""}
          </p>
        </div>
      </div>
    </Link>
  );
}

export default function BusinessesPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <BusinessesInner />
    </Suspense>
  );
}
