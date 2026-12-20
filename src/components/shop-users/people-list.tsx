"use client";

import { FeedLoadSentinel } from "@/components/feed-load-trigger";
import { Chips, EmptyState, ErrorState, Loading, PeoplePage } from "@/components/shop-users/ui";
import { Input } from "@/components/ui/input";
import {
  NO_FILTERS,
  plural,
  type CourierFilter,
  type JoinedRange,
  type ListFilters,
  type Page,
  type PeopleStatus,
} from "@/lib/shop-users-client";
import { useResource } from "@/lib/use-resource";
import { Loader2, Search, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

const STATUS_OPTIONS: { key: PeopleStatus; label: string }[] = [
  { key: "all", label: "Tous" },
  { key: "active", label: "Actifs" },
  { key: "suspended", label: "Suspendus" },
];

const JOINED_OPTIONS: { key: JoinedRange; label: string }[] = [
  { key: "all", label: "Inscrits : toutes dates" },
  { key: "7d", label: "Inscrits : 7 jours" },
  { key: "30d", label: "Inscrits : 30 jours" },
  { key: "90d", label: "Inscrits : 3 mois" },
  { key: "365d", label: "Inscrits : 1 an" },
];

const KIND_OPTIONS: { key: CourierFilter; label: string }[] = [
  { key: "all", label: "Tous les types" },
  { key: "independent", label: "Indépendants" },
  { key: "partner", label: "Partenaires" },
  { key: "shop", label: "Affectés boutique" },
  { key: "unavailable", label: "Indisponibles" },
];

/** Filtres gardés le temps de la visite : on les retrouve en revenant d'une fiche. */
const memory = new Map<string, ListFilters>();

type Props<T extends { id: string }> = {
  /** Identifie la liste (catégorie + boutique ou partenaire). */
  listKey: string;
  title: string;
  subtitle: string;
  fetchPage: (filters: ListFilters, page: number) => Promise<Page<T>>;
  renderItem: (item: T) => ReactNode;
  searchPlaceholder: string;
  emptyTitle: string;
  emptyBody?: string;
  kindFilter?: boolean;
  /** Recherche et filtres (absents pour les vendeurs). */
  filterable?: boolean;
  headerExtra?: ReactNode;
};

/** Liste paginée par le serveur : recherche différée, filtres, suite au défilement. */
export function PeopleList<T extends { id: string }>({
  listKey,
  title,
  subtitle,
  fetchPage,
  renderItem,
  searchPlaceholder,
  emptyTitle,
  emptyBody,
  kindFilter = false,
  filterable = true,
  headerExtra,
}: Props<T>) {
  const [filters, setFilters] = useState<ListFilters>(() => memory.get(listKey) ?? NO_FILTERS);
  const [search, setSearch] = useState(filters.q);

  function change(patch: Partial<ListFilters>) {
    const next = { ...filters, ...patch };
    memory.set(listKey, next);
    setFilters(next);
  }

  // La recherche part 350 ms après la dernière frappe.
  const typed = search.trim();
  useEffect(() => {
    if (typed === filters.q) return;
    const timer = window.setTimeout(() => {
      const next = { ...filters, q: typed };
      memory.set(listKey, next);
      setFilters(next);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [typed, filters, listKey]);

  const key = `${listKey}:${JSON.stringify(filters)}`;
  const first = useResource(key, () => fetchPage(filters, 1));
  const total = first.data?.total ?? 0;
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  return (
    <PeoplePage title={title} subtitle={subtitle}>
      {headerExtra}
      {filterable ? (
        <>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autoComplete="off"
              maxLength={80}
              className="h-11 rounded-xl pl-10 text-base"
            />
          </div>
          <Chips
            label="Statut"
            options={STATUS_OPTIONS}
            value={filters.status}
            onChange={(status) => change({ status })}
          />
          <Chips
            label="Date d’inscription"
            options={JOINED_OPTIONS}
            value={filters.joined}
            onChange={(joined) => change({ joined })}
          />
          {kindFilter ? (
            <Chips
              label="Type de livreur"
              options={KIND_OPTIONS}
              value={filters.kind}
              onChange={(kind) => change({ kind })}
            />
          ) : null}
        </>
      ) : null}
      {first.data ? (
        <p role="status" className="text-xs font-bold text-muted-foreground">
          {plural(total, "résultat", "résultats")}
        </p>
      ) : null}

      {first.loading ? (
        <Loading />
      ) : first.error ? (
        <ErrorState message={first.error} onRetry={first.retry} />
      ) : first.data && first.data.items.length > 0 ? (
        <Pages
          key={key}
          first={first.data}
          fetchPage={(page) => fetchPage(filters, page)}
          renderItem={renderItem}
        />
      ) : filtered ? (
        <EmptyState
          icon={Search}
          title="Aucun résultat"
          body="Essayez une autre recherche ou d’autres filtres."
        />
      ) : (
        <EmptyState icon={Users} title={emptyTitle} body={emptyBody} />
      )}
    </PeoplePage>
  );
}

/** Première page, puis les suivantes au défilement. */
function Pages<T extends { id: string }>({
  first,
  fetchPage,
  renderItem,
}: {
  first: Page<T>;
  fetchPage: (page: number) => Promise<Page<T>>;
  renderItem: (item: T) => ReactNode;
}) {
  const [more, setMore] = useState<Page<T>[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const last = more.at(-1) ?? first;
  const items = new Map([first, ...more].flatMap((page) => page.items.map((item) => [item.id, item])));

  async function loadMore() {
    if (busy.current || !last.hasMore) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchPage(last.page + 1);
      setMore((prev) => [...prev, next]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Chargement impossible");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  return (
    <>
      <ul className="flex flex-col gap-2.5">
        {[...items.values()].map((item) => (
          <li key={item.id}>{renderItem(item)}</li>
        ))}
      </ul>
      {loading ? (
        <div role="status" aria-label="Chargement de la suite" className="flex justify-center py-4">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
      ) : error ? (
        // Pas de nouvel essai automatique : il tournerait en boucle sans réseau.
        <div role="alert" className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void loadMore()}
            className="min-h-11 shrink-0 cursor-pointer px-2 font-extrabold text-primary"
          >
            Réessayer
          </button>
        </div>
      ) : last.hasMore ? (
        <FeedLoadSentinel
          onVisible={() => void loadMore()}
          rootSelector=".app-main"
          resumeKey={items.size}
        />
      ) : null}
    </>
  );
}
