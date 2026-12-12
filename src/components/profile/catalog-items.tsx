"use client";

import { compactCount } from "@/lib/growth/challenge-look";
import { isVideoUrl, mediaCoverUrl } from "@/lib/media";
import {
  catalogThumb,
  isLow,
  isOut,
  isPromo,
  type CatalogProduct,
} from "@/lib/profile-catalog";
import { cn, formatMoney } from "@/lib/utils";
import {
  Check,
  Eye,
  Heart,
  ImageIcon,
  PackageCheck,
  Pencil,
  Video,
} from "lucide-react";
import Link from "next/link";
import type { MouseEvent } from "react";

type ItemProps = {
  item: CatalogProduct;
  selectMode: boolean;
  selected: boolean;
  onToggle: () => void;
  /** Appui long (tactile) : passe en sélection sur cet article. */
  onStartSelect: () => void;
};

function cover(item: CatalogProduct, width: 240 | 360 | 480) {
  return catalogThumb(mediaCoverUrl(item.images ?? []), width);
}

/** Clic en mode sélection : coche au lieu d'ouvrir la fiche. */
function pressHandlers({ selectMode, onToggle, onStartSelect }: ItemProps) {
  return {
    onClick: (event: MouseEvent) => {
      if (!selectMode) return;
      event.preventDefault();
      onToggle();
    },
    onContextMenu: (event: MouseEvent) => {
      const pointer = (event.nativeEvent as PointerEvent).pointerType;
      if (pointer !== "touch" || selectMode) return;
      event.preventDefault();
      onStartSelect();
    },
  };
}

function Thumb({ src, className }: { src: string | null; className?: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("absolute inset-0 size-full object-cover", className)}
      onError={(event) => {
        event.currentTarget.style.visibility = "hidden";
      }}
    />
  ) : (
    <span className="absolute inset-0 grid place-items-center">
      <ImageIcon className="size-6 text-white/35" />
    </span>
  );
}

/** `idle` : couleurs de la case vide ; `className` : position (gardée cochée). */
function CheckDot({
  on,
  idle,
  className,
}: {
  on: boolean;
  idle?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-[22px] place-items-center rounded-full border-2",
        on ? "border-[#FF6600] bg-[#FF6600] text-black" : idle,
        className,
      )}
    >
      {on ? <Check className="size-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

/** Case du mur (9:16) : badge d'état, prix, j'aime et vues. */
export function CatalogCell(props: ItemProps) {
  const { item, selectMode, selected } = props;
  const soldOut = isOut(item);
  const promo = item.promoPercent && item.promoPercent > 0 ? item.promoPercent : null;
  const flag = soldOut
    ? { label: item.status === "SOLD" ? "Vendu" : "Rupture", bg: "bg-black/70" }
    : promo
      ? { label: `-${promo}%`, bg: "bg-[#FF6600]" }
      : isLow(item)
        ? { label: `Plus que ${item.quantity}`, bg: "bg-[#B25E00]" }
        : null;
  const video = (item.images ?? []).some((url) => isVideoUrl(url));
  return (
    <Link
      href={`/product/${item.id}`}
      {...pressHandlers(props)}
      aria-label={`${item.title}, ${formatMoney(item.priceCents, item.currency)}, ${compactCount(item.likesCount ?? 0)} j’aime`}
      aria-pressed={selectMode ? selected : undefined}
      className={cn(
        "relative block aspect-[9/16] touch-manipulation overflow-hidden rounded-[4px] bg-[#111] select-none [-webkit-touch-callout:none]",
      )}
    >
      <Thumb src={cover(item, 360)} />
      {soldOut ? <span className="absolute inset-0 bg-black/45" /> : null}
      <span className="absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-black/35 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-black/80 to-transparent" />
      <span className="absolute inset-x-1.5 top-1.5 flex items-center justify-between">
        {flag ? (
          <span
            className={cn(
              "rounded-full px-[7px] py-0.5 text-[10px] font-black text-white",
              flag.bg,
            )}
          >
            {flag.label}
          </span>
        ) : (
          <span />
        )}
        {video && !selectMode ? (
          <Video className="size-3.5 fill-white text-white drop-shadow" />
        ) : null}
      </span>
      <span className="absolute inset-x-1.5 bottom-1.5 flex flex-col gap-[3px] text-white">
        <span className="truncate text-[13px] font-black">
          {formatMoney(item.priceCents, item.currency)}
        </span>
        <span className="flex items-center gap-2 text-[11px] font-extrabold">
          <span className="inline-flex items-center gap-[3px]">
            <Heart className="size-[11px] fill-white" />
            {compactCount(item.likesCount ?? 0)}
          </span>
          <span className="inline-flex items-center gap-[3px]">
            <Eye className="size-[11px]" />
            {compactCount(item.viewsCount ?? 0)}
          </span>
        </span>
      </span>
      {selected ? (
        // Cadre par-dessus l'image (un ring inset serait peint dessous).
        <span className="pointer-events-none absolute inset-0 rounded-[4px] border-2 border-[#FF6600]" />
      ) : null}
      {selectMode ? (
        <CheckDot
          on={selected}
          idle="border-white bg-black/35"
          className="absolute top-1.5 right-1.5"
        />
      ) : null}
    </Link>
  );
}

/**
 * Vue « gestion » : prix, stock, performance d'un coup d'œil + accès direct
 * à la modification.
 */
export function CatalogListRow(props: ItemProps) {
  const { item, selectMode, selected } = props;
  const out = isOut(item);
  const low = isLow(item);
  const compare =
    item.compareAtCents && item.compareAtCents > item.priceCents
      ? item.compareAtCents
      : null;
  const stock = out
    ? { label: item.status === "SOLD" ? "Vendu" : "Épuisé", tone: "text-live bg-live/15", dot: "bg-live" }
    : low
      ? { label: `Plus que ${item.quantity}`, tone: "text-[#FF6600] bg-[#FF6600]/15", dot: "bg-[#FF6600]" }
      : {
          label:
            typeof item.quantity === "number"
              ? `${item.quantity} en stock`
              : "En vente",
          tone: "text-trust bg-trust/15",
          dot: "bg-trust",
        };
  return (
    <div
      className={cn(
        "relative flex items-center gap-3 border-b border-[rgba(127,127,140,0.22)] px-4 py-2.5",
        selected && "bg-[#FF6600]/10",
      )}
    >
      <Link
        href={`/product/${item.id}`}
        {...pressHandlers(props)}
        aria-label={`${item.title}, ${formatMoney(item.priceCents, item.currency)}, ${stock.label}`}
        aria-pressed={selectMode ? selected : undefined}
        className="flex min-w-0 flex-1 touch-manipulation items-center gap-3 no-underline select-none [-webkit-touch-callout:none]"
      >
        <span className="relative h-[90px] w-[72px] shrink-0 overflow-hidden rounded-[10px] bg-[#1a1a1a]">
          <Thumb src={cover(item, 240)} />
          {out ? <span className="absolute inset-0 bg-black/50" /> : null}
          {isPromo(item) && item.promoPercent ? (
            <span className="absolute top-1 left-1 rounded-full bg-[#FF6600] px-[5px] py-px text-[9px] font-black text-white">
              -{item.promoPercent}%
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="line-clamp-2 text-sm leading-[18px] font-extrabold text-foreground">
            {item.title}
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-black text-foreground">
              {formatMoney(item.priceCents, item.currency)}
            </span>
            {compare ? (
              <span className="text-xs text-muted-foreground line-through">
                {formatMoney(compare, item.currency)}
              </span>
            ) : null}
          </span>
          <span className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-muted-foreground">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-[7px] py-0.5 font-extrabold",
                stock.tone,
              )}
            >
              <span className={cn("size-1.5 rounded-full", stock.dot)} />
              {stock.label}
            </span>
            <span className="inline-flex items-center gap-[3px]">
              <Heart className="size-3" />
              {compactCount(item.likesCount ?? 0)}
            </span>
            <span className="inline-flex items-center gap-[3px]">
              <Eye className="size-3" />
              {compactCount(item.viewsCount ?? 0)}
            </span>
            {item.soldCount ? (
              <span className="inline-flex items-center gap-[3px]">
                <PackageCheck className="size-3" />
                {compactCount(item.soldCount)}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
      {selectMode ? (
        <button
          type="button"
          onClick={props.onToggle}
          aria-label={selected ? "Retirer de la sélection" : "Sélectionner"}
          className="cursor-pointer"
        >
          <CheckDot on={selected} idle="border-[#888]" />
        </button>
      ) : (
        <Link
          href={`/shops/products?edit=${encodeURIComponent(item.id)}`}
          aria-label={`Modifier ${item.title}`}
          className="grid size-[34px] shrink-0 place-items-center rounded-full border border-[rgba(127,127,140,0.22)] text-foreground transition-colors hover:bg-[rgba(127,127,140,0.12)]"
        >
          <Pencil className="size-[15px]" />
        </Link>
      )}
    </div>
  );
}
