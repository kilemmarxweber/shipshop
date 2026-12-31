"use client";

import type { ReactNode } from "react";
import { AlertCircle, ShieldCheck, Star, Trophy } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { trustWords, type ShopKind } from "@/lib/business/shop-words";
import { UNVERIFIED_COLORS, VERIFIED_COLORS, type ShopTrust } from "@/lib/shop-trust";

/**
 * Bandeau de confiance en tête de boutique (port de `VerifiedShopHero`) :
 * vert + jaune si le vendeur est vérifié (étoiles, « Top ventes »),
 * gris + orange sinon, avec un avertissement avant de payer.
 * `avatar` = avatar de la boutique (lien live, envoi de logo…).
 */
export function VerifiedShopHero({
  trust,
  avatar,
  kind,
}: {
  trust: ShopTrust;
  avatar: ReactNode;
  /** Type de Business : le titre le nomme (textes français). */
  kind?: ShopKind | null;
}) {
  const { t, locale } = useI18n();
  const ok = trust.verified;
  const top = trust.stars === 5;
  const words = locale === "fr" ? trustWords(kind) : null;
  const title = ok
    ? (words?.verified ?? t("shop.verifiedTitle"))
    : (words?.unverified ?? t("shop.unverifiedTitle"));
  return (
    <section
      className="relative flex flex-col items-center px-5 pb-5 text-center text-white"
      style={{ background: ok ? VERIFIED_COLORS.green : UNVERIFIED_COLORS.slate }}
      aria-label={title}
    >
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-14"
        style={{ background: ok ? VERIFIED_COLORS.gold : UNVERIFIED_COLORS.orange }}
      />
      <div className="relative mt-3 rounded-full border-4 border-white bg-white shadow-[0_3px_8px_rgba(0,0,0,0.22)]">
        {avatar}
      </div>
      {ok ? (
        <ShieldCheck className="mt-3 size-12" strokeWidth={1.6} aria-hidden />
      ) : (
        <AlertCircle
          className="mt-3 size-12"
          strokeWidth={1.6}
          style={{ color: UNVERIFIED_COLORS.orange }}
          aria-hidden
        />
      )}
      <h2 className="mt-1 text-xl font-black tracking-wide">
        {title}
      </h2>
      {ok ? (
        <>
          <div className="mt-2 flex gap-1" role="img" aria-label={`${trust.stars} ${t("shop.starsAria")}`}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Star
                key={n}
                className="size-6"
                aria-hidden
                style={
                  n <= trust.stars
                    ? { color: VERIFIED_COLORS.gold, fill: VERIFIED_COLORS.gold }
                    : { color: "rgba(255,255,255,0.45)" }
                }
              />
            ))}
          </div>
          {top && (
            <span
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-black"
              style={{ background: VERIFIED_COLORS.gold, color: VERIFIED_COLORS.greenDark }}
            >
              <Trophy className="size-3.5" aria-hidden />
              {t("shop.topBadge")}
            </span>
          )}
          <p className="mt-2 text-[13px] font-bold text-white/90">
            {trust.sales} {trust.sales > 1 ? t("shop.salesOther") : t("shop.salesOne")} ·{" "}
            {trust.promoCount} {trust.promoCount > 1 ? t("shop.promoOther") : t("shop.promoOne")}
          </p>
        </>
      ) : (
        <p className="mt-2 max-w-sm text-[13px] font-semibold leading-snug text-white/85">
          {words?.unverifiedWarn ?? t("shop.unverifiedWarn")}
        </p>
      )}
    </section>
  );
}
