"use client";

/**
 * « Que veux-tu publier ? », comme l'application : deux côtés, « Je vends » et
 * « Je cherche ». Écran large : la grande carte à gauche, les autres à droite.
 */
import { Images, List, Radio, Search, Share2, Video, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PROMO_NAME } from "@/lib/creator/creator";
import { cn } from "@/lib/utils";

const TONES = {
  orange: { card: "bg-[#FF6B00] text-[#1A0D03]", sub: "", icon: "", round: "bg-[#1A0D03] text-[#FF6B00]" },
  green: { card: "bg-[#00C853] text-[#03200E]", sub: "", icon: "", round: "bg-[#03200E] text-[#00C853]" },
  white: {
    card: "border border-black/10 bg-white text-[#0B0B10]",
    sub: "text-[#55555F]",
    icon: "text-[#FF6B00]",
    round: "bg-[#0B0B10] text-white",
  },
  peach: { card: "bg-[#FFD0A6] text-[#1A0D03]", sub: "", icon: "", round: "" },
} as const;

/**
 * hero : la grande, icône dans un rond en haut et texte en bas ;
 * row : un bandeau, icône à droite ; tile : demi-largeur, icône en haut.
 */
function ChooserCard({
  variant,
  tone,
  href,
  Icon,
  title,
  subtitle,
  className,
}: {
  variant: "hero" | "row" | "tile";
  tone: keyof typeof TONES;
  href: string;
  Icon: LucideIcon;
  title: React.ReactNode;
  subtitle: string;
  className?: string;
}) {
  const colors = TONES[tone];
  const hero = variant === "hero";
  const row = variant === "row";
  return (
    <Link
      href={href}
      className={cn(
        "flex min-w-0 rounded-[26px] no-underline transition active:scale-[0.99]",
        hero && "flex-col justify-between gap-4 p-[22px]",
        row && "min-h-[74px] items-center gap-3.5 px-[22px] py-3.5",
        variant === "tile" &&
          "min-h-[150px] flex-col justify-between gap-3 p-4 sm:min-h-[170px] [@media(max-height:700px)]:min-h-[136px] [@media(max-height:700px)]:gap-2 [@media(max-height:700px)]:p-3.5",
        colors.card,
        className,
      )}
    >
      {hero ? (
        <span className={cn("grid size-16 shrink-0 place-items-center rounded-full", colors.round)}>
          <Icon aria-hidden className="size-[30px]" />
        </span>
      ) : row ? null : (
        <Icon aria-hidden className={cn("size-9", colors.icon)} />
      )}
      <span className={cn("block min-w-0", row && "flex-1")}>
        <span
          className={cn(
            "block font-heading font-bold",
            hero ? "text-[30px] leading-[35px] sm:text-4xl sm:leading-[42px]" : "text-xl leading-6",
          )}
        >
          {title}
        </span>
        <span
          className={cn(
            "mt-1 block font-semibold",
            hero ? "max-w-80 text-[15px] leading-5" : "text-[13px] leading-[18px]",
            colors.sub,
          )}
        >
          {subtitle}
        </span>
      </span>
      {row ? <Icon aria-hidden className={cn("size-10 shrink-0", colors.icon)} /> : null}
    </Link>
  );
}

/* Petit téléphone : cartes resserrées pour tout voir sans défiler. */
const HERO =
  "h-[clamp(190px,36svh,420px)] [@media(max-height:700px)]:h-[164px] [@media(max-height:700px)]:p-4 min-[900px]:h-auto min-[900px]:flex-1";

export function PublishChooser({
  hasShop,
  buyerOnly,
  shopId,
}: {
  hasShop: boolean;
  /** Compte qui achète seulement : pas de côté « Je vends ». */
  buyerOnly: boolean;
  /** Business demandé dans l'adresse (« Publier » depuis sa carte). */
  shopId?: string;
}) {
  const [side, setSide] = useState<"sell" | "search">("sell");
  const searching = buyerOnly || side === "search";
  const quickHref = shopId ? `/publish/quick?shopId=${encodeURIComponent(shopId)}` : "/publish/quick";

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col px-2.5 pt-5 pb-4 sm:px-4 min-[900px]:max-w-[1024px]">
      <h1 className="px-1 pb-4 font-heading text-[26px] leading-8 font-bold">Que veux-tu publier ?</h1>

      {buyerOnly ? null : (
        <div role="tablist" className="mb-4 flex rounded-full bg-muted p-1">
          {(
            [
              { value: "sell", label: "Je vends" },
              { value: "search", label: "Je cherche" },
            ] as const
          ).map((item) => {
            const on = item.value === side;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setSide(item.value)}
                className={cn(
                  "min-h-11 flex-1 cursor-pointer rounded-full text-[15px] font-extrabold",
                  on ? "bg-[#FF6B00] text-[#1A0D03]" : "text-foreground",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Écran large : deux colonnes, à la hauteur de la fenêtre. */}
      <div className="flex flex-col gap-2.5 min-[900px]:h-[clamp(360px,58svh,560px)] min-[900px]:flex-row">
        {searching ? (
          <>
            <ChooserCard
              variant="hero"
              tone="green"
              href="/wanted/new"
              Icon={Search}
              title="Je cherche"
              subtitle="Dis ton budget, les Business te répondent."
              className={HERO}
            />
            <ChooserCard
              variant="row"
              tone="white"
              href="/wanted"
              Icon={List}
              title="Mes demandes"
              subtitle="Tes demandes et les offres reçues"
              className="min-[900px]:flex-1"
            />
          </>
        ) : (
          <>
            {hasShop ? (
              <ChooserCard
                variant="hero"
                tone="orange"
                href={quickHref}
                Icon={Video}
                title="Ajout rapide"
                subtitle="Filme, mets le prix, publie. Puis le suivant."
                className={HERO}
              />
            ) : (
              <ChooserCard
                variant="hero"
                tone="orange"
                href="/publish?mode=sell"
                Icon={Images}
                title="Publier un article"
                subtitle="Photos ou vidéos, son, prix"
                className={HERO}
              />
            )}
            <div className="flex min-w-0 flex-col gap-2.5 min-[900px]:flex-1">
              <ChooserCard
                variant="row"
                tone="white"
                href="/creator"
                Icon={Radio}
                title="Vendre en live"
                subtitle="Montre tes articles en direct"
              />
              <div className="flex gap-2.5 min-[900px]:flex-1">
                {hasShop ? (
                  <ChooserCard
                    variant="tile"
                    tone="green"
                    href="/publish?mode=sell"
                    Icon={Images}
                    title={
                      <>
                        Publication
                        <br />
                        détaillée
                      </>
                    }
                    subtitle="Photos ou vidéos, son, prix"
                    className="flex-1"
                  />
                ) : null}
                <ChooserCard
                  variant="tile"
                  tone="peach"
                  href="/earn"
                  Icon={Share2}
                  title={PROMO_NAME}
                  subtitle="Vends les articles des autres"
                  className="flex-1"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
