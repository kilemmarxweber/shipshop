"use client";

import { usePageBack } from "@/components/back-nav-context";
import { CourierSpace } from "@/components/courier/courier-space";
import { FeedLoadSentinel } from "@/components/feed-load-trigger";
import { Skeleton } from "@/components/motion/skeleton";
import { PageLoader } from "@/components/page-loader";
import { CatalogCell, CatalogListRow } from "@/components/profile/catalog-items";
import { CatalogToolbar } from "@/components/profile/catalog-toolbar";
import { ProfileLiveButton } from "@/components/profile/profile-live-button";
import { ProfileAvatar } from "@/components/profile/settings-ui";
import {
  loadShopOrders,
  openOrderCount,
  ShopOrdersPanel,
} from "@/components/profile/shop-orders-panel";
import { ShopPicker, type ShopPickerShop } from "@/components/shop-picker";
import { PartnerSpace } from "@/components/shop-users/partner-space";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchJson } from "@/lib/fetch-json";
import { compactCount } from "@/lib/growth/challenge-look";
import {
  type CatalogFilter,
  type CatalogProduct,
  type CatalogSort,
  type CatalogTotals,
  type CatalogView,
} from "@/lib/profile-catalog";
import { useAccountSummary } from "@/lib/use-account-summary";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { useRequireSession } from "@/lib/use-require-session";
import { useResource } from "@/lib/use-resource";
import { useWorkAccount } from "@/lib/use-work-account";
import { cn } from "@/lib/utils";
import {
  Filter,
  LayoutGrid,
  Loader2,
  Pencil,
  PlusCircle,
  Receipt,
  Settings,
  SquareCheckBig,
  Trash2,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { rememberMyShops } from "@/lib/business/shop-kind-memory";
import { fetchMyShops } from "@/lib/my-shops";

type ShopRow = ShopPickerShop & {
  slug: string;
  logoUrl?: string | null;
  description?: string | null;
  owner?: { id?: string; name?: string | null } | null;
};

const SHOP_KEY = "profile.catalogShopId";
const VIEW_KEY = "profile.catalogView";
const PAGE = 24;

function readPref(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* navigation privée */
  }
}

function handleOf(user?: { phone?: string | null; email?: string } | null) {
  const phone = user?.phone?.replace(/\D/g, "") ?? "";
  if (phone.length >= 4) return `@user${phone.slice(-6)}`;
  const mail = user?.email?.split("@")[0]?.replace(/[^a-zA-Z0-9]/g, "") ?? "";
  if (mail) return `@${mail.slice(0, 16).toLowerCase()}`;
  return "@kwetushop";
}

/** Même ligne que la flèche retour : ⚙ à droite ; défile avec le profil. */
/** `tab` : accueil d'un partenaire, sans ligne « retour » au-dessus. */
function SettingsLink({ tab = false }: { tab?: boolean }) {
  return (
    <div
      className={cn(
        "pointer-events-none relative z-40 flex justify-end px-4 md:px-8",
        tab ? "mt-3" : "-mt-7",
      )}
    >
      <Link
        href="/profile/settings"
        aria-label="Paramètres"
        className="pointer-events-auto grid size-10 place-items-center rounded-full border border-[rgba(127,127,140,0.22)] bg-card text-foreground shadow-sm transition-colors hover:bg-muted"
      >
        <Settings className="size-5" />
      </Link>
    </div>
  );
}

/**
 * Profil du compte connecté. Livreur ou partenaire de livraison : seulement
 * son espace de travail. Les autres : le catalogue.
 */
export default function ProfilePage() {
  usePageBack({ fallbackHref: "/" });
  const { allowed } = useRequireSession();
  const { work, loading } = useWorkAccount();
  if (!allowed || loading) return <PageLoader />;
  if (!work?.role) return <CatalogProfile />;
  return (
    <div className="relative flex flex-1 flex-col">
      <SettingsLink tab={work.role === "partner"} />
      <div className="pt-5">{work.role === "courier" ? <CourierSpace /> : <PartnerSpace />}</div>
    </div>
  );
}

/**
 * Profil catalogue (type TikTok, comme l'app) : identité, boutique choisie,
 * budget, puis le catalogue. ⚙ ouvre les paramètres.
 */
function CatalogProfile() {
  const router = useRouter();
  const { session, allowed, summary } = useAccountSummary();
  const userId = session?.user?.id;
  const [shops, setShops] = useState<ShopRow[] | null>(null);
  const [shopId, setShopId] = useState("");
  const [isOwner, setIsOwner] = useState(false);
  const [view, setView] = useState<CatalogView>("grid");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const [sort, setSort] = useState<CatalogSort>("recent");
  const [totals, setTotals] = useState<CatalogTotals | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Vendeur : le catalogue d'abord, les commandes à un clic. */
  const [pane, setPane] = useState<"catalogue" | "orders">("catalogue");

  // Boutiques d'abord : la boutique mémorisée doit encore être à soi avant
  // de charger son catalogue (une seule requête, pas deux).
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchMyShops<{ shops?: ShopRow[]; isPlatformOwner?: boolean }>().then(({ data }) => {
      if (!alive) return;
      rememberMyShops(userId, data);
      const list = data?.shops ?? [];
      const owner = Boolean(data?.isPlatformOwner);
      const stored = readPref(SHOP_KEY) ?? "";
      const valid = list.some((shop) => shop.id === stored);
      setIsOwner(owner);
      setShopId(valid ? stored : owner ? "" : (list[0]?.id ?? ""));
      setView(readPref(VIEW_KEY) === "list" ? "list" : "grid");
      setShops(list);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  const catalog = usePaginatedList<CatalogProduct>({
    enabled: Boolean(userId && shops),
    deps: [userId, shopId, filter, sort],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({
        mine: "1",
        limit: String(PAGE),
        filter,
        sort,
      });
      if (shopId) params.set("shopId", shopId);
      if (cursor) params.set("cursor", cursor);
      return `/api/products?${params}`;
    },
    extract: (json) => {
      const data = json as {
        products?: CatalogProduct[];
        nextCursor?: string | null;
        counts?: CatalogTotals["counts"];
        stats?: CatalogTotals["stats"];
      };
      // 1re page seulement : totaux de tout le catalogue.
      if (data.counts && data.stats) {
        setTotals({ counts: data.counts, stats: data.stats });
      }
      return {
        items: (data.products ?? []).filter(
          (p) => p.status !== "HIDDEN" && p.status !== "DRAFT",
        ),
        nextCursor: data.nextCursor ?? null,
      };
    },
  });

  const products = catalog.items;
  const selectedShop = useMemo(
    () => shops?.find((shop) => shop.id === shopId) ?? null,
    [shops, shopId],
  );
  const seller = (shops?.length ?? 0) > 0;
  const showOrders = seller && pane === "orders";
  // Commandes de la boutique choisie (« all » : toutes mes boutiques) ; le
  // compteur de l'onglet est chargé même sur le catalogue.
  const shopOrders = useResource(
    seller && userId ? `shop-orders:${userId}:${shopId || "all"}` : null,
    () => loadShopOrders(shopId),
  );
  const openOrders = openOrderCount(shopOrders.data);

  if (!allowed || !session || !shops) return <PageLoader />;

  const user = summary?.user ?? null;
  const displayName =
    selectedShop?.name || user?.name || session.user.name || "Utilisateur";
  const displayImage =
    user?.image ??
    session.user.image ??
    selectedShop?.logoUrl ??
    shops[0]?.logoUrl ??
    null;
  // LIVE : réservé au propriétaire d'une boutique (l'équipe Kwetu Shop voit
  // toutes les boutiques sans être vendeuse).
  const ownShops = shops.filter((shop) => shop.owner?.id === userId);
  const liveShop =
    ownShops.find((shop) => shop.id === shopId) ?? ownShops[0] ?? null;
  const bio = selectedShop?.description?.trim() || null;
  const firstLoad = catalog.loading && products.length === 0;
  const counts = totals?.counts ?? null;
  const followers = totals?.stats.followers ?? 0;
  const likes = totals?.stats.likes ?? 0;
  const shopCount = totals?.stats.shops ?? (shopId ? 1 : shops.length);

  function exitSelect() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function startSelect(id: string) {
    setSelectMode(true);
    setSelectedIds(new Set([id]));
  }

  function onShopChange(id: string) {
    setShopId(id);
    writePref(SHOP_KEY, id);
    exitSelect();
  }

  function changeView(next: CatalogView) {
    setView(next);
    writePref(VIEW_KEY, next);
  }

  function openShop() {
    const slug = selectedShop?.slug || shops?.[0]?.slug;
    router.push(slug ? `/shop/${slug}` : "/shops");
  }

  function editSelected() {
    const [id] = Array.from(selectedIds);
    if (selectedIds.size !== 1 || !id) {
      toast.message("Sélectionne un seul article pour modifier");
      return;
    }
    exitSelect();
    router.push(`/shops/products?edit=${encodeURIComponent(id)}`);
  }

  async function removeSelected() {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    setBusy(true);
    let hard = 0;
    let soft = 0;
    let failed = 0;
    for (const id of ids) {
      const item = products.find((p) => p.id === id);
      if (!item) continue;
      // Sans paiement : suppression définitive. Sinon retrait de la boutique
      // (HIDDEN) pour garder les traces de paiement.
      const { res } = item.canDelete
        ? await fetchJson(`/api/products/${id}`, { method: "DELETE" })
        : await fetchJson(`/api/products/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "HIDDEN" }),
          });
      if (!res.ok) failed += 1;
      else if (item.canDelete) hard += 1;
      else soft += 1;
    }
    const parts: string[] = [];
    if (hard) parts.push(`${hard} supprimé${hard > 1 ? "s" : ""}`);
    if (soft) parts.push(`${soft} retiré${soft > 1 ? "s" : ""} du Business`);
    if (failed) {
      toast.error(
        `${failed} article${failed > 1 ? "s" : ""} non modifié${failed > 1 ? "s" : ""}, réessaie`,
      );
    }
    if (parts.length) toast.success(parts.join(" · "));
    setBusy(false);
    setConfirmDelete(false);
    exitSelect();
    catalog.reload();
  }

  const total = firstLoad
    ? "Chargement…"
    : counts
      ? `${compactCount(counts.all)} article${counts.all > 1 ? "s" : ""}`
      : `${products.length}${catalog.hasMore ? "+" : ""} articles`;

  // Vendeur : sur toute la largeur, pour que LIVE reste à côté de « J'aime ».
  const stats = (
    <div
      className={cn(
        "flex gap-[18px]",
        liveShop ? "flex-wrap gap-y-2" : "mt-2.5",
      )}
    >
      <dl className="flex gap-[18px]">
        {(
          [
            [compactCount(shopCount), `Business`],
            [firstLoad ? "…" : compactCount(followers), "Followers"],
            [firstLoad ? "…" : compactCount(likes), "J’aime"],
          ] as const
        ).map(([value, label]) => (
          <div key={label} className="flex flex-col-reverse gap-0.5">
            <dt className="text-xs font-semibold text-muted-foreground">
              {label}
            </dt>
            <dd className="text-[17px] font-extrabold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {liveShop && userId ? (
        <ProfileLiveButton userId={userId} shop={liveShop} />
      ) : null}
    </div>
  );

  return (
    <div className="relative flex flex-1 flex-col">
      <SettingsLink />

      <div className="flex flex-col gap-3 px-4 pt-5 pb-2 md:px-8">
        <div className="flex items-start gap-3 pt-1">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="truncate text-[22px] font-extrabold">
              {displayName}
            </h1>
            <p className="text-sm font-semibold text-muted-foreground">
              {handleOf(user)}
            </p>
            {liveShop ? null : stats}
          </div>
          <Link
            href="/profile/settings/account"
            aria-label="Photo de profil, compte"
            className="rounded-full"
          >
            <ProfileAvatar
              name={displayName}
              image={displayImage}
              className={liveShop ? "size-[72px] text-[28px]" : "size-[88px] text-[32px]"}
            />
          </Link>
        </div>
        {liveShop ? stats : null}

        {bio ? (
          <p className="line-clamp-3 text-sm leading-5 whitespace-pre-line">
            {bio}
          </p>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2 md:items-start">
          <Link
            href="/wallet"
            className={cn(
              "flex items-center justify-between rounded-2xl border border-trust/30 bg-trust/10 px-3.5 py-3 no-underline transition-colors hover:bg-trust/15",
              !seller && "md:col-span-2",
            )}
          >
            <span>
              <span className="block text-xs font-bold text-muted-foreground">
                Budget des achats
              </span>
              <span className="mt-0.5 block text-[22px] font-extrabold text-trust tabular-nums">
                {summary ? summary.balance : "…"}
              </span>
            </span>
            <Wallet className="size-[22px] text-trust" />
          </Link>

          {seller && shops ? (
            <div className="flex flex-col gap-2">
              <div className="min-w-0">
                {shops.length === 1 ? (
                  <p className="flex h-[46px] items-center gap-2 rounded-xl border border-[rgba(127,127,140,0.22)] bg-[rgba(127,127,140,0.12)] px-3 text-sm font-bold">
                    <span className="sr-only">Business : </span>
                    <span className="truncate">{shops[0]!.name}</span>
                  </p>
                ) : (
                  <ShopPicker
                    shops={shops}
                    value={shopId}
                    onChange={onShopChange}
                    placeholder="Business connecté"
                    allLabel={isOwner ? "Tous les Business" : undefined}
                    className="[&>button]:h-[46px] [&>button]:rounded-xl [&>button]:border-[rgba(127,127,140,0.22)] [&>button]:bg-[rgba(127,127,140,0.12)] [&>button]:font-bold"
                  />
                )}
              </div>
              <Link
                href="/onboarding"
                className="inline-flex min-h-8 items-center gap-1.5 self-start text-sm font-extrabold text-primary no-underline hover:underline"
              >
                <PlusCircle aria-hidden className="size-[18px]" />
                Ajouter un autre Business
              </Link>
            </div>
          ) : null}
        </div>

        {seller ? (
          <div
            role="tablist"
            aria-label="Business"
            className="flex gap-[3px] rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card p-[3px]"
          >
            {(
              [
                { key: "catalogue", label: "Catalogue", Icon: LayoutGrid },
                {
                  key: "orders",
                  label: openOrders ? `Commandes · ${openOrders}` : "Commandes",
                  Icon: Receipt,
                },
              ] as const
            ).map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={pane === key}
                onClick={() => {
                  setPane(key);
                  exitSelect();
                }}
                className={cn(
                  "flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[11px] text-sm font-extrabold transition-colors",
                  pane === key
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon aria-hidden className="size-4" />
                {label}
              </button>
            ))}
          </div>
        ) : null}

        {showOrders ? null : (
        <CatalogToolbar
          total={total}
          counts={counts}
          filter={filter}
          onFilter={(next) => {
            setFilter(next);
            exitSelect();
          }}
          sort={sort}
          onSort={setSort}
          view={view}
          onView={changeView}
          onOpenShop={openShop}
        />
        )}
      </div>

      {showOrders ? (
        <ShopOrdersPanel
          orders={shopOrders.data}
          loading={shopOrders.loading}
          error={shopOrders.error}
          onRetry={shopOrders.retry}
          multiShop={!shopId && (shops?.length ?? 0) > 1}
        />
      ) : (
      <>
      {firstLoad ? (
        <div
          role="status"
          aria-label="Chargement"
          className="mt-3 grid grid-cols-3 gap-1 md:grid-cols-4 lg:grid-cols-5"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-[4px]" />
          ))}
        </div>
      ) : products.length === 0 ? (
        catalog.loading ? (
          <div className="flex justify-center pt-10">
            <Loader2 className="size-6 animate-spin text-trust" />
          </div>
        ) : filter !== "all" ? (
          <div className="flex flex-col items-center gap-2.5 px-6 pt-10 text-center">
            <Filter className="size-7 text-muted-foreground" />
            <p className="text-lg font-extrabold">Aucun article pour ce filtre</p>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="mt-2 cursor-pointer rounded-full bg-card px-5 py-3 font-extrabold"
            >
              Voir tout le catalogue
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2.5 px-6 pt-10 text-center">
            <p className="text-lg font-extrabold">Aucun article</p>
            <p className="leading-5 text-muted-foreground">
              Publie un article pour remplir ton catalogue.
            </p>
            <Link
              href={shopId ? `/publish?shopId=${shopId}` : "/publish"}
              className="mt-2 rounded-full bg-primary px-5 py-3 font-extrabold text-primary-foreground no-underline"
            >
              Publier un article
            </Link>
          </div>
        )
      ) : view === "grid" ? (
        <div
          className={cn(
            "grid grid-cols-3 gap-0.5 transition-opacity md:grid-cols-4 lg:grid-cols-5",
            catalog.loading && "opacity-60",
          )}
        >
          {products.map((item) => (
            <CatalogCell
              key={item.id}
              item={item}
              selectMode={selectMode}
              selected={selectedIds.has(item.id)}
              onToggle={() => toggleSelect(item.id)}
              onStartSelect={() => startSelect(item.id)}
            />
          ))}
        </div>
      ) : (
        <div className={cn("transition-opacity", catalog.loading && "opacity-60")}>
          {products.map((item) => (
            <CatalogListRow
              key={item.id}
              item={item}
              selectMode={selectMode}
              selected={selectedIds.has(item.id)}
              onToggle={() => toggleSelect(item.id)}
              onStartSelect={() => startSelect(item.id)}
            />
          ))}
        </div>
      )}

      {catalog.hasMore ? (
        <FeedLoadSentinel
          onVisible={catalog.loadMore}
          rootSelector=".app-main"
          resumeKey={`${products.length}:${catalog.loadingMore ? 1 : 0}`}
        />
      ) : null}
      {catalog.loadingMore ? (
        <div className="flex justify-center py-5">
          <Loader2 className="size-6 animate-spin text-trust" />
        </div>
      ) : null}
      </>
      )}

      {/* Au-dessus de la barre d'onglets, collé au bas pendant le défilement. */}
      {selectMode ? (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-30 mx-3 mt-4 flex items-center justify-between gap-2.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-popover px-4 py-3 shadow-lg md:mx-8">
          <button
            type="button"
            onClick={exitSelect}
            className="cursor-pointer font-bold text-muted-foreground"
          >
            Annuler
          </button>
          <p className="font-extrabold" aria-live="polite">
            {selectedIds.size} sélectionné{selectedIds.size > 1 ? "s" : ""}
          </p>
          <div className="flex gap-3.5">
            <button
              type="button"
              disabled={busy || selectedIds.size !== 1}
              onClick={editSelected}
              className="flex cursor-pointer flex-col items-center gap-0.5 text-xs font-bold disabled:cursor-default disabled:opacity-40"
            >
              <Pencil className="size-[18px]" />
              Modifier
            </button>
            <button
              type="button"
              disabled={busy || selectedIds.size === 0}
              onClick={() => setConfirmDelete(true)}
              className="flex cursor-pointer flex-col items-center gap-0.5 text-xs font-bold text-live disabled:cursor-default disabled:opacity-40"
            >
              <Trash2 className="size-[18px]" />
              Supprimer
            </button>
          </div>
        </div>
      ) : products.length > 0 && !showOrders ? (
        // Flotte pendant le défilement ; en fin de liste, se pose sous la
        // dernière ligne au lieu de masquer son crayon.
        <div className="pointer-events-none sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-30 mt-3 flex justify-end px-4 md:px-8">
          <button
            type="button"
            onClick={() => setSelectMode(true)}
            aria-label="Sélectionner des articles"
            className="pointer-events-auto grid size-12 cursor-pointer place-items-center rounded-full border border-[rgba(127,127,140,0.22)] bg-card text-foreground shadow-lg transition-colors hover:bg-muted"
          >
            <SquareCheckBig className="size-5" />
          </button>
        </div>
      ) : null}

      <Dialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!busy) setConfirmDelete(open);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Supprimer la sélection ?</DialogTitle>
            <DialogDescription>
              Sans paiement : suppression définitive. Avec paiement : retrait du Business uniquement (traces conservées).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              Annuler
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void removeSelected()}
            >
              {busy ? "…" : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
