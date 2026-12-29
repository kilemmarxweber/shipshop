"use client";

import { ShipButton } from "@/components/ship-button";
import type { ShopPickerShop } from "@/components/shop-picker";
import { cn } from "@/lib/utils";
import { ChevronDown, Search, Square, SquareCheckBig, Store } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Au-delà, une recherche aide à trouver la boutique. */
const SEARCH_FROM = 7;

/**
 * Choix d'une, de plusieurs ou de toutes les boutiques. `value` vide = toutes.
 * Les cases cochées ne s'appliquent qu'avec le bouton : un seul chargement,
 * même si on en coche plusieurs.
 */
export function ShopMultiPicker({
  shops,
  value,
  onChange,
  allLabel,
  showOwner,
  className,
}: {
  shops: ShopPickerShop[];
  value: string[];
  onChange: (ids: string[]) => void;
  allLabel: string;
  /** Vue Kwetu Shop : plusieurs vendeurs, on précise à qui est la boutique. */
  showOwner: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const nameOf = (shop: ShopPickerShop) =>
    showOwner && shop.owner?.name ? `${shop.name} · ${shop.owner.name}` : shop.name;
  const chosen = shops.filter((shop) => value.includes(shop.id));
  const label =
    chosen.length === 0
      ? `${allLabel} (${shops.length})`
      : chosen.length === 1
        ? nameOf(chosen[0]!)
        : `${chosen.length} boutiques : ${chosen.map((shop) => shop.name).join(", ")}`;
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? shops.filter((shop) =>
        `${shop.name} ${shop.slug ?? ""} ${shop.owner?.name ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
    : shops;

  function apply() {
    onChange(draft.length === shops.length ? [] : draft);
    setOpen(false);
  }

  const option = (key: string, text: string, on: boolean, onToggle: () => void) => (
    <button
      key={key}
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        "flex min-h-[46px] w-full cursor-pointer items-center gap-2.5 px-3.5 text-left text-sm font-semibold hover:bg-muted",
        on && "bg-primary/10 hover:bg-primary/15",
      )}
    >
      {on ? (
        <SquareCheckBig className="size-5 shrink-0 text-primary" />
      ) : (
        <Square className="size-5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{text}</span>
    </button>
  );

  return (
    <div
      ref={rootRef}
      className={cn(
        "overflow-hidden rounded-[14px] border bg-card",
        open ? "border-primary" : "border-[rgba(127,127,140,0.22)]",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Boutiques affichées : ${label}`}
        onClick={() => {
          setDraft(value);
          setQ("");
          setOpen((current) => !current);
        }}
        className="flex min-h-12 w-full cursor-pointer items-center gap-2.5 px-3.5 text-left"
      >
        <Store className="size-[18px] shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-sm font-bold">{label}</span>
        <ChevronDown
          className={cn("size-[18px] shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <>
          {shops.length >= SEARCH_FROM ? (
            <label className="mx-2.5 mb-2 flex h-11 items-center gap-2 rounded-xl bg-muted px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Rechercher une boutique"
                className="min-w-0 flex-1 bg-transparent outline-none sm:text-sm"
              />
            </label>
          ) : null}
          <div className="max-h-[264px] overflow-y-auto overscroll-contain">
            {needle ? null : option("all", allLabel, draft.length === 0, () => setDraft([]))}
            {filtered.map((shop) =>
              option(shop.id, nameOf(shop), draft.includes(shop.id), () =>
                setDraft((current) =>
                  current.includes(shop.id)
                    ? current.filter((id) => id !== shop.id)
                    : [...current, shop.id],
                ),
              ),
            )}
            {filtered.length === 0 ? (
              <p className="p-3.5 text-[13px] text-muted-foreground">Aucune boutique à ce nom</p>
            ) : null}
          </div>
          <div className="p-2.5">
            <ShipButton
              label={
                draft.length === 0
                  ? "Afficher toutes les boutiques"
                  : draft.length === 1
                    ? "Afficher cette boutique"
                    : `Afficher ces ${draft.length} boutiques`
              }
              onClick={apply}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
