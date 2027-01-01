"use client";

import { useBackLevel } from "@/components/back-nav-context";
import { Input } from "@/components/ui/input";
import { fetchJson } from "@/lib/fetch-json";
import { showcaseRows } from "@/lib/live-showcase";
import { cn, formatMoney } from "@/lib/utils";
import {
  ChevronLeft,
  List,
  Loader2,
  Radio,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { mediaCoverUrl } from "@/lib/media";

export type LiveCatalogProduct = {
  id: string;
  title: string;
  description: string | null;
  images: string[];
  priceCents: number;
  currency: string;
  category: string;
  shop: { name: string };
};

type Props = {
  liveId: string;
  open: boolean;
  isHost?: boolean;
  presentedProductId?: string | null;
  seed?: LiveCatalogProduct[];
  scrollY?: number;
  /** Viewer : suit le défilement et le produit montrés par le vendeur. */
  follow?: boolean;
  /** Viewer : le vendeur montre sa liste en ce moment. */
  hostSharing?: boolean;
  /** Viewer : produit dont l'achat se prépare. */
  buyingId?: string | null;
  onScroll?: (ratio: number) => void;
  onClose: () => void;
  onPick: (product: LiveCatalogProduct) => void;
  onClearPresented?: () => void;
  onBuy?: (product: LiveCatalogProduct) => void;
  onFollowChange?: (follow: boolean) => void;
};

export function LiveProductPicker({
  liveId,
  open,
  isHost = false,
  presentedProductId,
  seed,
  scrollY = 0,
  follow = false,
  hostSharing = false,
  buyingId,
  onScroll,
  onClose,
  onPick,
  onClearPresented,
  onBuy,
  onFollowChange,
}: Props) {
  const [q, setQ] = useState("");
  useBackLevel(open, onClose);
  const [category, setCategory] = useState("");
  const [products, setProducts] = useState<LiveCatalogProduct[]>(seed ?? []);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [localView, setLocalView] = useState<LiveCatalogProduct | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const viewer = !isHost;
  const following = viewer && follow;
  // Recherche : host, ou viewer qui parcourt seul (la liste suivie reste
  // complète pour défiler comme celle du vendeur).
  const canSearch = isHost || !following;
  const query = canSearch ? q.trim() : "";
  const cat = canSearch ? category : "";

  // Le poll renvoie un nouveau tableau à chaque changement du live (chat…) :
  // ne recharger que si le catalogue change, et ne pas écraser un filtre.
  const seedKey = seed?.map((row) => row.id).join(",") ?? "";
  const hasSeed = seedKey.length > 0;
  const filtered = Boolean(query || cat);
  useEffect(() => {
    if (seed?.length && !filtered) setProducts(seed);
  }, [seed, filtered]);

  useEffect(() => {
    if (!open) {
      setLocalView(null);
      return;
    }
    const t = window.setTimeout(() => {
      void (async () => {
        setLoading(!hasSeed);
        const params = new URLSearchParams();
        if (query) params.set("q", query);
        if (cat) params.set("category", cat);
        const { data } = await fetchJson<{
          products?: LiveCatalogProduct[];
          categories?: string[];
        }>(`/api/growth/lives/${liveId}/products?${params}`);
        setProducts(data?.products ?? []);
        if (data?.categories) setCategories(data.categories);
        setLoading(false);
      })();
    }, 180);
    return () => window.clearTimeout(t);
  }, [open, liveId, query, cat, seedKey, hasSeed]);

  // Host : le produit présenté. Viewer : celui du vendeur s'il le suit,
  // sinon celui qu'il a ouvert lui-même.
  const showRemote = isHost
    ? Boolean(presentedProductId)
    : following && Boolean(presentedProductId);
  const presented = useMemo(() => {
    const id = showRemote ? presentedProductId : localView?.id;
    if (!id) return null;
    return (
      products.find((row) => row.id === id) ??
      (localView?.id === id ? localView : null)
    );
  }, [localView, presentedProductId, products, showRemote]);
  const remoteTitle = presentedProductId
    ? (products.find((row) => row.id === presentedProductId)?.title ?? null)
    : null;

  useEffect(() => {
    const el = listRef.current;
    if (!el || !following || presented) return;
    const max = el.scrollHeight - el.clientHeight;
    el.scrollTop = (Number.isFinite(scrollY) ? scrollY : 0) * Math.max(0, max);
  }, [following, presented, products.length, scrollY, open]);

  if (!open) return null;

  function show(product: LiveCatalogProduct) {
    setLocalView(product);
    if (isHost) {
      onPick(product);
      return;
    }
    // Choisir un produit soi-même = parcourir librement.
    if (following) onFollowChange?.(false);
  }

  function backToList() {
    setLocalView(null);
    if (isHost) {
      onClearPresented?.();
      return;
    }
    if (showRemote) onFollowChange?.(false);
  }

  function setMode(next: boolean) {
    if (next) {
      // La liste suivie est celle du vendeur : sans filtre.
      setQ("");
      setCategory("");
      setLocalView(null);
    }
    onFollowChange?.(next);
  }

  const buyButton = (p: LiveCatalogProduct, big = false) =>
    onBuy && viewer ? (
      <button
        type="button"
        disabled={buyingId === p.id}
        onClick={(e) => {
          e.stopPropagation();
          onBuy(p);
        }}
        aria-label={`Acheter ${p.title}`}
        className={cn(
          "grid shrink-0 place-items-center rounded-full bg-[#7dffb3] font-extrabold text-[#05140F] transition active:scale-95 disabled:opacity-70",
          big ? "h-12 w-full text-sm" : "h-9 min-w-[76px] px-3 text-[11px]",
        )}
      >
        {buyingId === p.id ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          "Acheter"
        )}
      </button>
    ) : null;

  return (
    <>
      <button
        type="button"
        aria-label="Fermer le catalogue"
        className="absolute inset-0 z-[39] bg-black/45"
        onClick={onClose}
      />
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 z-40 flex max-h-[70%] flex-col rounded-t-3xl border border-white/15 bg-[#121218]/98 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <ShoppingBag className="size-4 shrink-0 text-[#7dffb3]" />
            <p className="min-w-0 text-sm leading-snug font-bold break-words">
              {presented
                ? presented.title
                : isHost
                  ? "Produits du live"
                  : `Produits (${products.length})`}
            </p>
          </div>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (isHost && presented) {
                backToList();
                return;
              }
              onClose();
            }}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-white/15"
            aria-label="Fermer"
          >
            <X className="size-4" />
          </button>
        </div>
        {presented ? (
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 pt-2">
            <button
              type="button"
              onClick={backToList}
              className="flex items-center gap-1 text-[12px] font-bold text-white/70"
            >
              <ChevronLeft className="size-4" />
              Liste
            </button>
            {viewer && showRemote ? (
              <p className="text-[11px] font-bold text-[#7dffb3]">
                En présentation par le vendeur
              </p>
            ) : null}
            {mediaCoverUrl(presented.images) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={mediaCoverUrl(presented.images) ?? undefined}
                alt=""
                className="h-44 w-full rounded-2xl object-cover"
              />
            ) : (
              <div className="h-44 rounded-2xl bg-white/10" />
            )}
            <p className="text-lg leading-snug font-extrabold">
              {presented.title}
            </p>
            <p className="text-base font-extrabold text-[#7dffb3]">
              {formatMoney(presented.priceCents)}
            </p>
            <p className="text-sm leading-relaxed text-white/75">
              {presented.description?.trim() ||
                (isHost
                  ? "Pas de description — explique le produit à l’oral."
                  : showRemote
                    ? "Le vendeur présente ce produit en direct."
                    : "Pose ta question dans le chat du live.")}
            </p>
            {buyButton(presented, true)}
          </div>
        ) : (
          <>
            {viewer ? (
              <div
                role="tablist"
                className="mx-4 mt-2 flex gap-1.5 rounded-2xl bg-white/6 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={following}
                  disabled={!hostSharing}
                  onClick={() => setMode(true)}
                  className={cn(
                    "flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-center text-[12px] leading-tight font-extrabold transition disabled:opacity-40",
                    following ? "bg-[#7dffb3] text-[#05140F]" : "text-white",
                  )}
                >
                  <Radio className="size-3.5 shrink-0" />
                  Suivre le vendeur
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!following}
                  onClick={() => setMode(false)}
                  className={cn(
                    "flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-center text-[12px] leading-tight font-extrabold transition",
                    !following ? "bg-[#7dffb3] text-[#05140F]" : "text-white",
                  )}
                >
                  <List className="size-3.5 shrink-0" />
                  Parcourir
                </button>
              </div>
            ) : null}
            <p className="px-4 pt-2 text-[11px] leading-snug text-white/55">
              {isHost
                ? "Tes spectateurs voient cette liste et peuvent aussi la parcourir. Touche Voir pour présenter un produit."
                : following
                  ? "Tu vois ce que montre le vendeur. Fais défiler ou touche un produit pour choisir toi-même."
                  : hostSharing
                    ? "Fais défiler et choisis. Touche « Suivre le vendeur » pour revoir sa présentation."
                    : "Fais défiler le Business et achète quand tu veux."}
            </p>
            {isHost && showcaseRows(liveId, products).length ? (
              <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <span className="shrink-0 text-[11px] text-white/55">À montrer</span>
                {showcaseRows(liveId, products).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => show(p)}
                    aria-label={`Présenter ${p.title}`}
                    className={cn(
                      "max-w-44 shrink-0 truncate rounded-full border px-3.5 py-2 text-[12px] font-extrabold",
                      p.id === presentedProductId ? "border-[#7dffb3]/70" : "border-white/20",
                    )}
                  >
                    {p.title}
                  </button>
                ))}
              </div>
            ) : null}
            {viewer && !following && presentedProductId && remoteTitle ? (
              <button
                type="button"
                onClick={() => setMode(true)}
                className="mx-4 mt-2 flex items-center gap-2 rounded-2xl border border-[#7dffb3]/45 bg-[#7dffb3]/10 px-3 py-2.5 text-left"
              >
                <span className="size-2 shrink-0 rounded-full bg-[#FF3B5C]" />
                <span className="min-w-0 flex-1 text-[12px] leading-snug font-bold">
                  En présentation : {remoteTitle}
                </span>
                <span className="shrink-0 text-[12px] font-extrabold text-[#7dffb3]">
                  Voir
                </span>
              </button>
            ) : null}
            {canSearch ? (
              <div className="px-4 pt-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-white/40" />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Rechercher un produit…"
                    className="h-10 border-white/15 bg-white/10 pl-9 text-white placeholder:text-white/40"
                  />
                </div>
                {categories.length > 0 ? (
                  <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                    <FilterChip
                      active={!category}
                      label="Tous"
                      onClick={() => setCategory("")}
                    />
                    {categories.map((c) => (
                      <FilterChip
                        key={c}
                        active={category === c}
                        label={c}
                        onClick={() => setCategory(c === category ? "" : c)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            <ul
              ref={listRef}
              onScroll={(e) => {
                if (!isHost) return;
                const el = e.currentTarget;
                const max = el.scrollHeight - el.clientHeight;
                onScroll?.(
                  max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0,
                );
              }}
              // Le viewer qui fait défiler lui-même passe en mode libre.
              onWheel={() => {
                if (following) onFollowChange?.(false);
              }}
              onTouchMove={() => {
                if (following) onFollowChange?.(false);
              }}
              className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-3 pb-4"
            >
              {loading ? (
                <li className="py-8 text-center text-xs text-white/45">
                  Chargement…
                </li>
              ) : products.length === 0 ? (
                <li className="py-8 text-center text-xs text-white/45">
                  {query || cat
                    ? "Aucun produit ne correspond."
                    : "Aucun produit pour ce live."}
                </li>
              ) : (
                products.map((p) => {
                  const isPresented = p.id === presentedProductId;
                  return (
                    <li key={p.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => show(p)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            show(p);
                          }
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-3 rounded-2xl border bg-white/5 p-2 text-left transition hover:bg-white/10 active:scale-[0.99]",
                          isPresented ? "border-[#7dffb3]/70" : "border-white/10",
                        )}
                      >
                        {mediaCoverUrl(p.images) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={mediaCoverUrl(p.images) ?? undefined}
                            alt=""
                            className="size-14 shrink-0 rounded-xl object-cover"
                          />
                        ) : (
                          <div className="size-14 shrink-0 rounded-xl bg-white/10" />
                        )}
                        <div className="min-w-0 flex-1">
                          {isPresented ? (
                            <p className="text-[10px] font-extrabold text-[#7dffb3]">
                              En présentation
                            </p>
                          ) : null}
                          <p className="line-clamp-2 text-sm leading-snug font-semibold">
                            {p.title}
                          </p>
                          <p className="text-[11px] text-[#7dffb3]">
                            {formatMoney(p.priceCents)}
                            {p.category ? ` · ${p.category}` : ""}
                          </p>
                          {p.description ? (
                            <p className="mt-0.5 line-clamp-1 text-[10px] text-white/50">
                              {p.description}
                            </p>
                          ) : null}
                        </div>
                        {isHost ? (
                          <span className="shrink-0 rounded-full bg-[#7dffb3] px-2.5 py-1.5 text-[10px] font-bold text-[#05140F]">
                            Voir
                          </span>
                        ) : (
                          buyButton(p)
                        )}
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold",
        active ? "bg-white text-black" : "bg-white/10 text-white/70",
      )}
    >
      {label}
    </button>
  );
}
