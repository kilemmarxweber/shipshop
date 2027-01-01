"use client";

import Link from "next/link";
import { ShoppingBag, Star } from "lucide-react";
import { MediaThumb } from "@/components/media-thumb";
import { hasPromoPrice } from "@/components/product-price-tag";
import { compactCount } from "@/lib/growth/challenge-look";
import type { UserLocale } from "@/lib/user-locale";
import { usePartnerAccount } from "@/lib/use-work-account";
import { cn, formatMoney } from "@/lib/utils";

export type FeedBuyProduct = {
  id: string;
  title: string;
  images: string[];
  priceCents: number;
  currency?: string | null;
  compareAtCents?: number | null;
  promoPercent?: number | null;
  likesCount?: number;
  commentsCount?: number;
  soldCount?: number;
};

export function FeedBuyCard({
  product,
  onBuy,
  buyLabel,
  reviewsLabel,
  locale,
  className,
}: {
  product: FeedBuyProduct;
  onBuy: () => void;
  buyLabel: string;
  reviewsLabel: string;
  locale?: UserLocale;
  className?: string;
}) {
  const partner = usePartnerAccount();
  const promo = hasPromoPrice(product);
  const percent = promo
    ? (product.promoPercent ??
      Math.round(
        (1 - product.priceCents / (product.compareAtCents as number)) * 100,
      ))
    : 0;
  const reviews =
    product.commentsCount ||
    product.soldCount ||
    product.likesCount ||
    0;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onBuy}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onBuy();
        }
      }}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-[1.35rem] border border-border bg-card/95 p-2 pr-2 pl-2 text-card-foreground shadow-[0_10px_28px_rgba(0,0,0,0.28)] backdrop-blur-xl sm:gap-3 sm:p-2.5",
        className,
      )}
    >
      <Link
        href={`/product/${product.id}`}
        className="contents"
        onClick={(e) => e.stopPropagation()}
      >
        <MediaThumb
          images={product.images}
          className="size-14 shrink-0 rounded-[0.9rem] ring-1 ring-border sm:size-[3.6rem]"
        />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-bold leading-tight sm:text-sm">
          {product.title}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-semibold">
          {reviews > 0 ? (
            <>
              <Star className="size-3 fill-[#ffc107] text-[#ffc107]" />
              <span className="text-muted-foreground">
                ({compactCount(reviews, locale)} {reviewsLabel})
              </span>
            </>
          ) : null}
          {promo ? (
            <span className="font-extrabold text-[#ff4d9a]">−{percent}%</span>
          ) : null}
        </p>
        {/* Carte étroite : l'ancien prix passe à la ligne, hors de vue, plutôt que sous « Acheter ». */}
        <p className="mt-0.5 flex h-[1.4rem] flex-wrap items-baseline gap-x-1.5 overflow-hidden whitespace-nowrap sm:h-6">
          <span className="font-heading text-[15px] font-black tracking-tight text-trust sm:text-base">
            {formatMoney(product.priceCents, product.currency ?? undefined)}
          </span>
          {promo ? (
            <span className="text-[11px] font-semibold text-muted-foreground line-through">
              {formatMoney(
                product.compareAtCents as number,
                product.currency ?? undefined,
              )}
            </span>
          ) : null}
        </p>
      </div>
      {partner ? null : (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onBuy();
        }}
        className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-gradient-to-r from-[#FF6600] to-[#FF7A00] px-3 text-[12px] font-extrabold text-black shadow-[0_8px_18px_rgba(255,102,0,0.35)] transition hover:brightness-110 active:scale-[0.97] sm:min-h-12 sm:px-3.5 sm:text-[13px]"
      >
        <ShoppingBag className="size-4" strokeWidth={2.4} />
        {buyLabel}
      </button>
      )}
    </div>
  );
}
