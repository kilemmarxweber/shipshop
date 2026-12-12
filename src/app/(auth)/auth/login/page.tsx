"use client";

import { useBackNav } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { LocaleToggle } from "@/components/locale-toggle";
import {
  SOCIAL_PROVIDER_LABEL,
  SocialBrandIcon,
  type SocialProvider,
} from "@/components/social-brand-icons";
import { authClient } from "@/lib/auth-client";
import { mapAuthError } from "@/lib/auth-errors";
import { useDeviceCountryIso } from "@/lib/device-country";
import { fetchJson } from "@/lib/fetch-json";
import {
  COUNTRY_DIALS,
  DEFAULT_DIAL,
  composePhone,
  countryByDial,
  countryByIso,
  countryMatches,
  flagEmoji,
  keepsLeadingZero,
  looksLikeEmail,
  looksLikeEmailInput,
  nationalDigits,
  splitPhone,
  type CountryDial,
} from "@/lib/phone";
import { safeNextPath } from "@/lib/safe-next";
import type { UserLocale } from "@/lib/user-locale";
import { cn } from "@/lib/utils";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  Mail,
  Phone,
  Search,
  ShoppingBag,
  Smartphone,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Via = "phone" | "email";

const SOCIALS = [
  { id: "google", label: "continueGoogle" },
  { id: "facebook", label: "continueFacebook" },
  { id: "tiktok", label: "continueTiktok" },
] as const satisfies readonly { id: SocialProvider; label: string }[];

function isProvider(value: string | null): value is SocialProvider {
  return value === "google" || value === "facebook" || value === "tiktok";
}

/** `?identifier=` (retour du mot de passe oublié) : bon onglet, bon pays. */
function presetFrom(raw: string | null) {
  const value = raw?.trim() ?? "";
  if (value && looksLikeEmailInput(value)) {
    return { via: "email" as Via, email: value, iso: null, national: "" };
  }
  if (!value) return { via: "phone" as Via, email: "", iso: null, national: "" };
  const parts = splitPhone(value);
  return {
    via: "phone" as Via,
    email: "",
    iso: countryByDial(parts.dial).iso as string,
    national: parts.national,
  };
}

function regionNames(locale: UserLocale) {
  try {
    return new Intl.DisplayNames([locale], { type: "region" });
  } catch {
    return null;
  }
}

/** Noms de pays dans la langue choisie (la liste est rédigée en français). */
function useCountryName(locale: UserLocale) {
  return useMemo(() => {
    const names = locale === "fr" ? null : regionNames(locale);
    return (c: CountryDial) => names?.of(c.iso) ?? c.label;
  }, [locale]);
}

const FIELD =
  "flex min-h-[50px] items-center gap-2 rounded-xl bg-foreground/[0.08] px-3 transition-shadow focus-within:ring-2 focus-within:ring-trust/60";
const INPUT =
  "min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none placeholder:text-muted-foreground/70";
const ICON = "size-[18px] shrink-0 text-muted-foreground";

/**
 * Connexion, comme l'écran de l'app : réseaux sociaux, puis téléphone (avec
 * indicatif et règles du pays) ou e-mail. Langue en haut, pas de thème ici.
 */
export default function LoginPage() {
  const router = useRouter();
  const nav = useBackNav();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next");
  const next = safeNextPath(rawNext);
  const { t, locale } = useI18n();
  const countryName = useCountryName(locale);

  const [preset] = useState(() => presetFrom(searchParams.get("identifier")));
  const [via, setVia] = useState<Via>(preset.via);
  // Indicatif : pays choisi, sinon celui de l'appareil, sinon la RDC.
  const deviceIso = useDeviceCountryIso();
  const [pickedIso, setPickedIso] = useState<string | null>(preset.iso);
  const country =
    countryByIso(pickedIso ?? deviceIso) ?? countryByDial(DEFAULT_DIAL);
  const [national, setNational] = useState(preset.national);
  const [email, setEmail] = useState(preset.email);
  const [password, setPassword] = useState("");
  const [hidePass, setHidePass] = useState(true);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<"form" | SocialProvider | null>(null);
  // Retour d'un réseau social refusé (?error=…&social=google).
  const [linkHint] = useState<SocialProvider | null>(() => {
    const provider = searchParams.get("social");
    return searchParams.get("error") === "account_not_linked" &&
      isProvider(provider)
      ? provider
      : null;
  });
  const reported = useRef(false);

  const filtered = useMemo(
    () =>
      COUNTRY_DIALS.filter(
        (c) =>
          countryMatches(c, query) ||
          countryName(c).toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [query, countryName],
  );

  const nextQuery = rawNext ? `?next=${encodeURIComponent(next)}` : "";

  // Message du retour social, une seule fois, puis URL propre.
  useEffect(() => {
    const error = searchParams.get("error");
    if (!error || reported.current) return;
    reported.current = true;
    const provider = searchParams.get("social");
    const name = isProvider(provider) ? SOCIAL_PROVIDER_LABEL[provider] : "";
    toast.error(
      (error === "account_not_linked"
        ? t("auth.socialNotLinked")
        : t("auth.socialFailed")
      ).replace("{provider}", name),
    );
    router.replace(`/auth/login${nextQuery}`, { scroll: false });
  }, [searchParams, t, router, nextQuery]);

  function close() {
    if (nav?.goBack) nav.goBack("/");
    else router.push("/");
  }

  function onPhoneChange(raw: string) {
    // Numéro collé avec + ou 00 : on suit son indicatif.
    if (/^\s*(\+|00)/.test(raw)) {
      const parts = splitPhone(raw);
      setPickedIso(countryByDial(parts.dial, country.iso).iso);
      setNational(parts.national);
      return;
    }
    setNational(nationalDigits(raw, country.max, country.dial));
  }

  function pickCountry(next: CountryDial) {
    setPickedIso(next.iso);
    setNational((current) => nationalDigits(current, next.max, next.dial));
    setPicking(false);
    setQuery("");
  }

  function identifier() {
    return via === "phone"
      ? composePhone(country.dial, national)
      : email.trim().toLowerCase();
  }

  function identifierOk() {
    if (via === "phone") {
      if (national.length < country.min) {
        toast.error(
          t("auth.phoneTooShort")
            .replace("{country}", countryName(country))
            .replace("{n}", String(country.min)),
        );
        return false;
      }
      return true;
    }
    if (!looksLikeEmail(email)) {
      toast.error(t("auth.emailInvalid"));
      return false;
    }
    return true;
  }

  async function social(provider: SocialProvider) {
    setPending(provider);
    const back = new URLSearchParams({ social: provider });
    if (rawNext) back.set("next", next);
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: next,
      errorCallbackURL: `/auth/login?${back}`,
    });
    if (!error) return; // Redirection vers le réseau en cours.
    setPending(null);
    toast.error(
      (error.status === 503
        ? t("auth.socialUnavailable")
        : t("auth.socialFailed")
      ).replace("{provider}", SOCIAL_PROVIDER_LABEL[provider]),
    );
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!identifierOk()) return;
    // À la connexion on ne juge pas la longueur : le serveur vérifie.
    if (!password) {
      toast.error(t("auth.passwordRequired"));
      return;
    }
    const id = identifier();
    setPending("form");
    // Le serveur lit l'identifiant, e-mail ou numéro, dans `email`.
    const { error } = await authClient.signIn.email({ email: id, password });
    if (error) {
      setPending(null);
      toast.error(mapAuthError(error, t, t("auth.failed")));
      return;
    }

    const forceCheck = await fetchJson<{ required?: boolean }>(
      "/api/auth/password-reset/first-login",
    );
    if (forceCheck.res.ok && forceCheck.data?.required) {
      window.sessionStorage.setItem("ss:first-login-identifier", id);
      window.sessionStorage.setItem("ss:first-login-old-password", password);
      toast.info("Change ton mot de passe avant de continuer");
      router.push("/auth/first-login-password");
      router.refresh();
      return;
    }

    toast.success(t("auth.welcome"));
    router.push(next);
    router.refresh();
  }

  const filled = via === "phone" ? national : email.trim();
  const forgotHref = filled
    ? `/auth/forgot-password?identifier=${encodeURIComponent(identifier())}`
    : "/auth/forgot-password";
  const busy = pending !== null;

  return (
    <div className="flex min-h-full w-full flex-1 flex-col px-[22px] pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] pb-[calc(max(1rem,env(safe-area-inset-bottom,0px))+0.75rem)]">
      <header className="mx-auto flex w-full max-w-[440px] items-center justify-between gap-3 pb-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-trust">
            <ShoppingBag className="size-[18px] text-[#04281c]" />
          </span>
          <h1 className="truncate text-xl font-extrabold">{t("auth.submit")}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <LocaleToggle />
          <button
            type="button"
            onClick={close}
            aria-label={t("common.close")}
            className="grid size-[34px] cursor-pointer place-items-center rounded-xl bg-foreground/[0.12] transition-colors hover:bg-foreground/[0.18]"
          >
            <X className="size-5" />
          </button>
        </div>
      </header>

      <form
        onSubmit={onSubmit}
        noValidate
        className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-2.5 py-2"
      >
        <p className="text-[13px] text-muted-foreground">
          {via === "phone" ? t("auth.viaPhoneHint") : t("auth.viaEmailHint")}
        </p>

        <div className="mb-1 flex flex-col gap-2">
          {SOCIALS.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              onClick={() => void social(item.id)}
              className="relative flex min-h-12 w-full cursor-pointer items-center justify-center rounded-[14px] border border-border bg-foreground/[0.06] px-11 text-[15px] font-bold transition-colors hover:bg-foreground/[0.1] disabled:cursor-default disabled:opacity-60"
            >
              <span className="absolute left-4 grid place-items-center">
                {pending === item.id ? (
                  <Loader2 className="size-[18px] animate-spin" />
                ) : (
                  <SocialBrandIcon provider={item.id} />
                )}
              </span>
              <span className="truncate">{t(`auth.${item.label}`)}</span>
            </button>
          ))}
          <p className="text-center text-xs leading-4 text-muted-foreground">
            {t("auth.socialHint")}
          </p>
          {linkHint ? (
            <p className="text-center text-xs leading-4 text-[#F59E0B]">
              {t("auth.socialNotLinked").replace(
                "{provider}",
                SOCIAL_PROVIDER_LABEL[linkHint],
              )}
            </p>
          ) : null}
          <p className="mt-0.5 text-center text-xs font-semibold text-muted-foreground">
            {t("auth.or")}
          </p>
        </div>

        <div
          role="tablist"
          className="flex gap-1 rounded-xl bg-foreground/[0.08] p-1"
        >
          {(
            [
              { id: "phone", label: t("auth.phone"), Icon: Phone },
              { id: "email", label: t("auth.email"), Icon: Mail },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={via === id}
              onClick={() => {
                setVia(id);
                setPicking(false);
              }}
              className={cn(
                "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] py-2 text-[13px] font-bold transition-colors",
                via === id
                  ? "bg-trust text-trust-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>

        {picking ? (
          <div className="flex flex-col gap-2">
            <label className={FIELD}>
              <Search className={ICON} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("auth.countrySearch")}
                aria-label={t("auth.countrySearch")}
                autoFocus
                className={INPUT}
              />
            </label>
            <ul className="max-h-[220px] overflow-y-auto overscroll-contain">
              {filtered.length === 0 ? (
                <li className="py-3 text-sm text-muted-foreground">
                  {t("auth.noCountry")}
                </li>
              ) : (
                filtered.map((c) => (
                  <li key={c.iso}>
                    <button
                      type="button"
                      onClick={() => pickCountry(c)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 border-b border-border/60 py-2.5 text-left",
                        c.iso === country.iso && "text-trust",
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
            <button
              type="button"
              onClick={() => setPicking(false)}
              className="cursor-pointer p-2 text-center font-bold text-trust"
            >
              {t("auth.closeList")}
            </button>
          </div>
        ) : (
          <>
            {via === "phone" ? (
              <>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPicking(true)}
                    aria-label={`${t("auth.chooseCountry")} : ${countryName(country)} ${country.dial}`}
                    className="flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-foreground/[0.08] px-2.5 transition-colors hover:bg-foreground/[0.12]"
                  >
                    <span className="text-lg leading-none" aria-hidden>
                      {flagEmoji(country.iso)}
                    </span>
                    <span className="font-bold">{country.dial}</span>
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </button>
                  <label className={cn(FIELD, "flex-1")}>
                    <Smartphone className={ICON} />
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      value={national}
                      onChange={(event) => onPhoneChange(event.target.value)}
                      placeholder={t("auth.phoneDigits").replace(
                        "{n}",
                        String(country.min),
                      )}
                      aria-label={t("auth.phone")}
                      className={INPUT}
                    />
                  </label>
                </div>
                <p className="-mt-1 text-xs text-muted-foreground">
                  {national.length}/{country.max} · {countryName(country)} ·{" "}
                  {keepsLeadingZero(country.dial)
                    ? t("auth.withZero")
                    : t("auth.withoutZero")}
                </p>
              </>
            ) : (
              <label className={FIELD}>
                <Mail className={ICON} />
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder={t("auth.emailPlaceholder")}
                  aria-label={t("auth.email")}
                  className={INPUT}
                />
              </label>
            )}

            <label className={FIELD}>
              <Lock className={ICON} />
              <input
                type={hidePass ? "password" : "text"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t("auth.password")}
                aria-label={t("auth.password")}
                className={INPUT}
              />
              <button
                type="button"
                onClick={() => setHidePass((value) => !value)}
                aria-label={
                  hidePass ? t("auth.showPassword") : t("auth.hidePassword")
                }
                className="grid size-8 cursor-pointer place-items-center text-muted-foreground"
              >
                {hidePass ? (
                  <EyeOff className="size-5" />
                ) : (
                  <Eye className="size-5" />
                )}
              </button>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-trust text-base font-extrabold text-trust-foreground transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-70"
            >
              {pending === "form" ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <>
                  <LogIn className="size-5" />
                  {t("auth.submit")}
                </>
              )}
            </button>
            <Link
              href={forgotHref}
              className="grid min-h-11 place-items-center p-2 text-center font-bold"
            >
              {t("auth.forgotLink")}
            </Link>
            <Link
              href={`/auth/register${nextQuery}`}
              className="grid min-h-11 place-items-center p-2 text-center font-bold text-trust"
            >
              {t("auth.createAccount")}
            </Link>
          </>
        )}
      </form>
    </div>
  );
}
