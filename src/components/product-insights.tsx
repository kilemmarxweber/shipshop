"use client";

import { Eye, MessageCircle, PackageCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useI18n } from "@/components/i18n-provider";
import { AnimatedCounter } from "@/components/motion/animated-counter";
import { FavoriteHeart } from "@/components/motion/favorite-heart";
import { fetchJson } from "@/lib/fetch-json";
import { isVideoUrl, videoPosterUrl } from "@/lib/media";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Blocs de la fiche produit de l'app mobile : statistiques (vues, j'aime,
 * avis, vendus), jauge de stock et « Nouveautés de la boutique ».
 */

const TONE = { green: "#00C853", orange: "#E8890C", red: "#D92D20" } as const;
/** Un article publié il y a moins de 14 jours est « Nouveau ». */
const NEW_DAYS = 14;

function compactCount(value: number) {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0).replace(/\.0$/, "")} k`;
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")} M`;
}

export function ProductStats({
  views,
  likes,
  liked,
  comments,
  sold,
  onLike,
  onComments,
}: {
  views: number;
  likes: number;
  liked: boolean;
  comments: number;
  sold: number;
  onLike: () => void;
  onComments: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-border bg-surface p-1.5">
      <Stat icon={<Eye className="size-[18px] text-[#00C853]" />} value={compactCount(views)} label={t("product.statViews")} />
      <Stat
        icon={
          <FavoriteHeart
            liked={liked}
            className="size-[18px] text-[#00C853]"
            filledClassName="fill-[#D92D20] text-[#D92D20]"
          />
        }
        value={<AnimatedCounter value={likes} format={compactCount} />}
        label={t("product.statLikes")}
        onClick={onLike}
        pressed={liked}
      />
      <Stat
        icon={<MessageCircle className="size-[18px] text-[#00C853]" />}
        value={compactCount(comments)}
        label={t("product.statReviews")}
        onClick={onComments}
      />
      <Stat icon={<PackageCheck className="size-[18px] text-[#00C853]" />} value={compactCount(sold)} label={t("product.statSold")} />
    </div>
  );
}

function Stat({
  icon,
  value,
  label,
  onClick,
  pressed,
}: {
  icon: React.ReactNode;
  value: React.ReactNode;
  label: string;
  onClick?: () => void;
  pressed?: boolean;
}) {
  const body = (
    <>
      {icon}
      <span className="text-sm font-extrabold leading-none tabular-nums">{value}</span>
      <span className="text-[10px] font-semibold text-muted-foreground">{label}</span>
    </>
  );
  const cls = "flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2";
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={cn(cls, "ss-press cursor-pointer transition-colors hover:bg-muted/50")}
    >
      {body}
    </button>
  );
}

export function ProductStockCard({
  remaining,
  sold,
  active,
}: {
  remaining: number;
  sold: number;
  active: boolean;
}) {
  const { t } = useI18n();
  const left = active ? Math.max(0, remaining) : 0;
  const inStock = left > 0;
  const original = Math.max(left + sold, left, 1);
  const tone = !inStock ? TONE.red : left <= Math.max(2, Math.ceil(original * 0.2)) ? TONE.orange : TONE.green;
  const fill = Math.max(0, Math.min(1, left / original));
  const countLabel = (left > 1 ? t("product.stockLeftOther") : t("product.stockLeftOne")).replace("{n}", String(left));

  return (
    <div className="rounded-2xl border border-border bg-surface p-3.5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-extrabold" style={{ color: tone }}>
          <span className="size-2.5 rounded-full" style={{ backgroundColor: tone }} aria-hidden />
          {inStock ? t("product.inStock") : t("product.outOfStock")}
        </p>
        <p className="text-xs font-semibold text-muted-foreground">{countLabel}</p>
      </div>
      <div
        className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={original}
        aria-valuenow={left}
        aria-label={countLabel}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${fill * 100}%`, backgroundColor: tone }}
        />
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {sold > 0
          ? (sold > 1 ? t("product.soldProtectedOther") : t("product.soldProtectedOne")).replace("{n}", String(sold))
          : t("product.protectedUntil")}
      </p>
    </div>
  );
}

type Novelty = {
  id: string;
  title: string;
  priceCents: number;
  currency?: string;
  images: string[];
  createdAt?: string | null;
};

function coverOf(images: string[]) {
  const first = images[0];
  if (!first) return null;
  return isVideoUrl(first) ? videoPosterUrl(first) : first;
}

export function ShopNovelties({
  shopId,
  shopSlug,
  currentId,
}: {
  shopId: string;
  shopSlug: string;
  currentId: string;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<{ key: string; list: Novelty[] } | null>(null);
  const [now] = useState(() => Date.now());
  const key = `${shopId}:${currentId}`;

  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams({ shopId, limit: "48", status: "ACTIVE" });
    void fetchJson<{ products?: Novelty[] }>(`/api/products?${params}`).then(({ res, data }) => {
      if (!alive || !res.ok) return;
      setRows({ key, list: data?.products ?? [] });
    });
    return () => {
      alive = false;
    };
  }, [shopId, key]);

  const novelties = useMemo(() => {
    if (!rows || rows.key !== key) return [];
    return rows.list
      .filter((row) => row.id !== currentId)
      .sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0))
      .slice(0, 10);
  }, [rows, key, currentId]);

  if (novelties.length === 0) return null;

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="font-heading text-base font-extrabold">{t("product.shopNews")}</h2>
        <Link href={`/shop/${shopSlug}`} className="text-sm font-bold text-[#00C853] hover:underline">
          {t("product.seeAll")}
        </Link>
      </div>
      <div className="-mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {novelties.map((row) => {
          const thumb = coverOf(row.images);
          const fresh = Date.parse(row.createdAt ?? "");
          const isNew = Number.isFinite(fresh) && now - fresh < NEW_DAYS * 86_400_000;
          return (
            <Link
              key={row.id}
              href={`/product/${row.id}`}
              className="ss-press-card relative w-32 shrink-0 snap-start overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="relative aspect-[3/4] bg-muted">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
                ) : null}
                {isNew ? (
                  <span className="absolute top-1.5 left-1.5 rounded-full bg-[#00C853] px-2 py-0.5 text-[10px] font-extrabold text-black">
                    {t("product.newBadge")}
                  </span>
                ) : null}
              </div>
              <div className="p-2">
                <p className="truncate text-xs font-bold">{row.title}</p>
                <p className="text-xs font-extrabold text-[#00C853]">{formatMoney(row.priceCents, row.currency)}</p>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
