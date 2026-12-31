"use client";

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { HScroll } from "@/components/h-scroll";
import { compactCount } from "@/lib/growth/challenge-look";
import {
  CATALOG_FILTERS,
  CATALOG_SORTS,
  type CatalogFilter,
  type CatalogSort,
  type CatalogView,
} from "@/lib/profile-catalog";
import { cn } from "@/lib/utils";
import { ArrowDownUp, Check, LayoutGrid, List, Store } from "lucide-react";
import { useState } from "react";

const ROUND =
  "grid shrink-0 cursor-pointer place-items-center rounded-full border border-[rgba(127,127,140,0.22)] text-foreground transition-colors hover:bg-[rgba(127,127,140,0.12)]";

/**
 * En-tête du catalogue vendeur : titre + total, filtres (avec compteurs du
 * serveur, tout le catalogue), tri et bascule grille / liste.
 */
export function CatalogToolbar({
  total,
  counts,
  filter,
  onFilter,
  sort,
  onSort,
  view,
  onView,
  onOpenShop,
}: {
  total: string;
  counts: Record<CatalogFilter, number> | null;
  filter: CatalogFilter;
  onFilter: (next: CatalogFilter) => void;
  sort: CatalogSort;
  onSort: (next: CatalogSort) => void;
  view: CatalogView;
  onView: (next: CatalogView) => void;
  onOpenShop: () => void;
}) {
  const [sortOpen, setSortOpen] = useState(false);
  const sortLabel = CATALOG_SORTS.find((row) => row.id === sort)?.label;

  return (
    <div className="flex flex-col gap-2.5 border-t border-[rgba(127,127,140,0.22)] pt-1.5 pb-2.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-black">Catalogue</h2>
          <p className="mt-px text-xs font-semibold text-muted-foreground">
            {total}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenShop}
          aria-label="Voir mon Business"
          className={cn(ROUND, "size-9")}
        >
          <Store className="size-[18px]" />
        </button>
        <div
          role="group"
          aria-label="Affichage"
          className="flex rounded-full border border-[rgba(127,127,140,0.22)] p-0.5"
        >
          {(["grid", "list"] as const).map((mode) => {
            const on = view === mode;
            const Icon = mode === "grid" ? LayoutGrid : List;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onView(mode)}
                aria-pressed={on}
                aria-label={mode === "grid" ? "Vue grille" : "Vue liste"}
                className={cn(
                  "grid h-[30px] w-[34px] cursor-pointer place-items-center rounded-full transition-colors",
                  on
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-4" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <HScroll className="min-w-0 flex-1 gap-1.5 py-0">
          {CATALOG_FILTERS.map((row) => {
            const on = filter === row.id;
            const n = counts?.[row.id];
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onFilter(row.id)}
                aria-pressed={on}
                className={cn(
                  "shrink-0 cursor-pointer rounded-full border px-3 py-1.5 text-xs font-extrabold whitespace-nowrap transition-colors",
                  on
                    ? "border-[#FF6600] bg-[#FF6600]/15 text-[#FF6600]"
                    : "border-[rgba(127,127,140,0.22)] text-foreground hover:bg-[rgba(127,127,140,0.10)]",
                )}
              >
                {row.label}
                {n != null ? ` · ${compactCount(n)}` : ""}
              </button>
            );
          })}
        </HScroll>
        <button
          type="button"
          onClick={() => setSortOpen(true)}
          aria-label={`Trier : ${sortLabel}`}
          className={cn(ROUND, "size-[34px]")}
        >
          <ArrowDownUp className="size-[15px]" />
        </button>
      </div>

      <Sheet open={sortOpen} onOpenChange={setSortOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="gap-1 rounded-t-[22px] border-border bg-popover px-5 pt-4 pb-[calc(2rem+env(safe-area-inset-bottom,0px))]"
        >
          <SheetTitle className="mb-1.5 text-base font-black">
            Trier par
          </SheetTitle>
          {CATALOG_SORTS.map((row) => {
            const on = row.id === sort;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  onSort(row.id);
                  setSortOpen(false);
                }}
                aria-pressed={on}
                className={cn(
                  "flex min-h-[46px] cursor-pointer items-center justify-between text-left text-[15px] font-bold",
                  on ? "text-[#FF6600]" : "text-foreground",
                )}
              >
                {row.label}
                {on ? <Check className="size-[18px]" /> : null}
              </button>
            );
          })}
        </SheetContent>
      </Sheet>
    </div>
  );
}
