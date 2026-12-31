"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { useI18n } from "@/components/i18n-provider";
import { LocaleToggle } from "@/components/locale-toggle";
import type { SocialProvider } from "@/components/social-brand-icons";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  COUNTRY_DIALS,
  countryMatches,
  flagEmoji,
  type CountryDial,
} from "@/lib/phone";
import type { UserLocale } from "@/lib/user-locale";
import { cn } from "@/lib/utils";

/**
 * Écrans de connexion et d'inscription du site, au design de l'app : fond
 * simple, un seul bloc centré, champs encadrés qui passent au vert au focus.
 * Écrans bas (≤ 760 px) : tout se resserre pour tenir sans défiler.
 */

export const AUTH_BOX =
  "flex min-h-[50px] items-center gap-2 rounded-xl border border-[rgba(127,127,140,0.30)] bg-card px-3 transition-colors focus-within:border-trust [@media(max-height:760px)]:min-h-[46px]";
export const AUTH_INPUT =
  "min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none placeholder:text-[rgba(127,127,140,0.8)]";
export const AUTH_ICON = "size-[18px] shrink-0 text-[#8d8d98]";

/** Noms de pays dans la langue choisie (la liste est rédigée en français). */
export function useCountryName(locale: UserLocale) {
  return useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    if (locale !== "fr") {
      try {
        names = new Intl.DisplayNames([locale], { type: "region" });
      } catch {
        names = null;
      }
    }
    return (country: CountryDial) => names?.of(country.iso) ?? country.label;
  }, [locale]);
}

/** Page entière : en-tête (logo, langue, fermer) puis le bloc centré. */
export function AuthScreen({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-full w-full flex-1 flex-col px-[22px] pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] pb-[calc(max(1rem,env(safe-area-inset-bottom,0px))+0.75rem)]">
      <header className="mx-auto flex w-full max-w-[440px] items-center justify-between gap-3 pb-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/kuetu-shop-logo.png"
            alt=""
            className="size-[42px] shrink-0 object-contain [@media(max-height:760px)]:size-9"
          />
          <span className="truncate font-heading text-xl font-extrabold tracking-tight">
            <span className="text-primary">Kuetu</span>{" "}
            <span className="text-trust">Shop</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <LocaleToggle variant="pill" />
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="grid size-[34px] cursor-pointer place-items-center rounded-xl bg-foreground/[0.12] transition-colors hover:bg-foreground/[0.18]"
          >
            <X className="size-5" />
          </button>
        </div>
      </header>
      {children}
    </div>
  );
}

/** Champ titré (inscription) : petit titre, info à droite, puis la boîte. */
export function AuthField({
  label,
  htmlFor,
  aside,
  children,
}: {
  label: string;
  htmlFor?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <label
          htmlFor={htmlFor}
          className="shrink-0 text-[11.5px] font-bold tracking-[0.2px] text-muted-foreground"
        >
          {label}
        </label>
        {aside ? (
          <span className="min-w-0 truncate text-[11px] font-semibold text-muted-foreground">
            {aside}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Indicatif (drapeau, +243 ⌄) | numéro, dans une seule boîte. */
export function PhoneBox({
  id,
  country,
  countryLabel,
  value,
  onChange,
  onOpenCountries,
  placeholder,
  end,
  autoComplete = "tel-national",
}: {
  id?: string;
  country: CountryDial;
  countryLabel: string;
  value: string;
  onChange: (raw: string) => void;
  onOpenCountries: () => void;
  placeholder: string;
  /** À droite du numéro (compteur de chiffres). */
  end?: ReactNode;
  autoComplete?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={AUTH_BOX}>
      <button
        type="button"
        onClick={onOpenCountries}
        aria-label={`${t("auth.chooseCountry")} : ${countryLabel} ${country.dial}`}
        className="flex shrink-0 cursor-pointer items-center gap-1 self-stretch font-bold"
      >
        <span className="text-lg leading-none" aria-hidden>
          {flagEmoji(country.iso)}
        </span>
        {country.dial}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </button>
      <span
        aria-hidden
        className="my-3 w-px self-stretch bg-[rgba(127,127,140,0.30)]"
      />
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={t("auth.phone")}
        className={AUTH_INPUT}
      />
      {end}
    </div>
  );
}

/** Choix de l'indicatif : tiroir du bas avec recherche (nom ou +code). */
export function CountrySheet({
  open,
  onOpenChange,
  current,
  onPick,
  countryName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: CountryDial;
  onPick: (country: CountryDial) => void;
  countryName: (country: CountryDial) => string;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return COUNTRY_DIALS.filter(
      (c) =>
        countryMatches(c, query) || countryName(c).toLowerCase().includes(needle),
    );
  }, [query, countryName]);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery("");
      }}
    >
      <SheetContent
        side="bottom"
        className="max-h-[80dvh] gap-0 rounded-t-3xl p-0"
      >
        <div
          aria-hidden
          className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-foreground/20"
        />
        <SheetTitle className="px-5 pt-3 pr-14 pb-2 text-base font-extrabold">
          {t("auth.chooseCountry")}
        </SheetTitle>
        <div className="px-5 pb-2">
          <label className={AUTH_BOX}>
            <Search className={AUTH_ICON} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("auth.countrySearch")}
              aria-label={t("auth.countrySearch")}
              className={AUTH_INPUT}
            />
          </label>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          {filtered.length === 0 ? (
            <li className="py-3 text-sm text-muted-foreground">
              {t("auth.noCountry")}
            </li>
          ) : (
            filtered.map((c) => (
              <li key={c.iso}>
                <button
                  type="button"
                  onClick={() => onPick(c)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 border-b border-border/60 py-2.5 text-left",
                    c.iso === current.iso && "text-trust",
                  )}
                >
                  <span className="text-lg leading-none" aria-hidden>
                    {flagEmoji(c.iso)}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    {countryName(c)}
                  </span>
                  <span className="font-bold">{c.dial}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

/** « ou » entre deux traits. */
export function AuthDivider({ label }: { label: string }) {
  return (
    <div
      role="separator"
      className="flex items-center gap-3 text-xs font-semibold text-muted-foreground"
    >
      <span className="h-px flex-1 bg-[rgba(127,127,140,0.30)]" />
      {label}
      <span className="h-px flex-1 bg-[rgba(127,127,140,0.30)]" />
    </div>
  );
}

/** Boutons réseaux aux couleurs de chaque marque (même rendu clair/sombre). */
export const SOCIAL_BUTTON_STYLE: Record<SocialProvider, string> = {
  google: "border-[#DADCE0] bg-white text-[#1F1F1F] hover:bg-[#F3F4F6]",
  facebook: "border-[#1877F2] bg-[#1877F2] text-white hover:bg-[#166FE0]",
  tiktok: "border-white/20 bg-black text-white hover:bg-[#151515]",
};

/** « G » Google en couleurs, comme sur le bouton officiel. */
export function GoogleColorIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden
      focusable="false"
      className={cn("size-[19px]", className)}
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** Minimum imposé par le serveur à la création d'un mot de passe. */
export const MIN_PASSWORD = 8;

/**
 * Force du mot de passe, 0 (vide) à 4 (solide) : longueur, majuscules et
 * minuscules, chiffres, symboles (ou 12 caractères). Trop court = 1.
 */
export function passwordScore(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  if (password.length < MIN_PASSWORD) return 1;
  let score = 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || password.length >= 12) score += 1;
  return Math.min(4, score) as 1 | 2 | 3 | 4;
}

/** Ce qui manque pour un mot de passe solide (conseil à côté de la jauge). */
export function passwordMissing(password: string) {
  return {
    letterCase: !(/[a-z]/.test(password) && /[A-Z]/.test(password)),
    digit: !/\d/.test(password),
    symbol: !/[^A-Za-z0-9]/.test(password) && password.length < 12,
  };
}

/** Jauge « split » : 4 segments qui se remplissent à la saisie. */
export function PasswordMeter({
  score,
  colorClass,
  label,
}: {
  score: number;
  colorClass: string;
  label: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={4}
      aria-valuenow={score}
      className="flex gap-1.5"
    >
      {[1, 2, 3, 4].map((step) => (
        <span
          key={step}
          className="h-1 flex-1 overflow-hidden rounded-full bg-[rgba(127,127,140,0.30)]"
        >
          <span
            className={cn(
              "block h-full rounded-full transition-[width] duration-200",
              colorClass,
              score >= step ? "w-full" : "w-0",
            )}
          />
        </span>
      ))}
    </div>
  );
}
