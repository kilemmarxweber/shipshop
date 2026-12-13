"use client";

import {
  AUTH_BOX,
  AUTH_ICON,
  AUTH_INPUT,
  AuthDivider,
  AuthScreen,
  CountrySheet,
  GoogleColorIcon,
  PhoneBox,
  SOCIAL_BUTTON_STYLE,
  useCountryName,
} from "@/components/auth-screen";
import { useBackNav } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import {
  SOCIAL_PROVIDER_LABEL,
  SocialBrandIcon,
  type SocialProvider,
} from "@/components/social-brand-icons";
import { SocialTermsNotice } from "@/components/terms-consent";
import { authClient } from "@/lib/auth-client";
import { mapAuthError } from "@/lib/auth-errors";
import { useDeviceCountryIso } from "@/lib/device-country";
import { fetchJson } from "@/lib/fetch-json";
import {
  DEFAULT_DIAL,
  composePhone,
  countryByDial,
  countryByIso,
  looksLikeEmail,
  looksLikeEmailInput,
  nationalDigits,
  splitPhone,
  type CountryDial,
} from "@/lib/phone";
import { safeNextPath } from "@/lib/safe-next";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  Mail,
  Phone,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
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

/**
 * Connexion, comme l'écran de l'app : un seul bloc sans défilement. Google,
 * Facebook, TikTok aux couleurs des marques, encart CGU, puis téléphone
 * (indicatif dans le champ) ou e-mail. Langue en haut, pas de thème ici.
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

  function pickCountry(picked: CountryDial) {
    setPickedIso(picked.iso);
    setNational((current) => nationalDigits(current, picked.max, picked.dial));
    setPicking(false);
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
    <AuthScreen onClose={close}>
      <form
        onSubmit={onSubmit}
        noValidate
        className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-2.5 py-2 [@media(max-height:760px)]:gap-2 [@media(max-height:680px)]:gap-1.5"
      >
        <p className="text-[13px] leading-[18px] font-medium text-muted-foreground [@media(max-height:680px)]:hidden">
          {t("auth.loginWelcome")}
        </p>

        <div className="flex flex-col gap-2 [@media(max-height:760px)]:gap-[7px]">
          {SOCIALS.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              onClick={() => void social(item.id)}
              className={cn(
                "relative flex min-h-12 w-full cursor-pointer items-center justify-center rounded-[14px] border px-12 text-[15px] font-bold transition-colors disabled:cursor-default disabled:opacity-70 [@media(max-height:760px)]:min-h-11",
                SOCIAL_BUTTON_STYLE[item.id],
              )}
            >
              <span className="absolute left-4 grid w-[22px] place-items-center">
                {pending === item.id ? (
                  <Loader2 className="size-[18px] animate-spin" />
                ) : item.id === "google" ? (
                  <GoogleColorIcon />
                ) : (
                  <SocialBrandIcon provider={item.id} className="size-5" />
                )}
              </span>
              <span className="truncate">{t(`auth.${item.label}`)}</span>
              <ChevronRight
                aria-hidden
                className="absolute right-3.5 size-[18px] opacity-75"
              />
            </button>
          ))}
        </div>
        <SocialTermsNotice variant="pill" />
        {linkHint ? (
          <p className="text-center text-xs leading-4 text-[#F59E0B]">
            {t("auth.socialNotLinked").replace(
              "{provider}",
              SOCIAL_PROVIDER_LABEL[linkHint],
            )}
          </p>
        ) : null}
        <AuthDivider label={t("auth.or")} />

        <div
          role="tablist"
          className="flex gap-1 rounded-xl bg-[rgba(127,127,140,0.14)] p-1"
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
              onClick={() => setVia(id)}
              className={cn(
                "flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] py-[9px] text-[13px] font-bold transition-colors [@media(max-height:760px)]:py-[7px]",
                via === id
                  ? "bg-trust text-trust-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-[15px]" />
              {label}
            </button>
          ))}
        </div>

        {via === "phone" ? (
          <PhoneBox
            country={country}
            countryLabel={countryName(country)}
            value={national}
            onChange={onPhoneChange}
            onOpenCountries={() => setPicking(true)}
            placeholder={t("auth.phoneNumber")}
            end={
              national ? (
                <span
                  className={cn(
                    "shrink-0 text-xs font-semibold",
                    national.length >= country.min
                      ? "text-trust"
                      : "text-muted-foreground",
                  )}
                >
                  {national.length}/{country.max}
                </span>
              ) : null
            }
          />
        ) : (
          <label className={AUTH_BOX}>
            <Mail className={AUTH_ICON} />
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
              className={AUTH_INPUT}
            />
          </label>
        )}

        <label className={AUTH_BOX}>
          <Lock className={AUTH_ICON} />
          <input
            type={hidePass ? "password" : "text"}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t("auth.password")}
            aria-label={t("auth.password")}
            className={AUTH_INPUT}
          />
          <button
            type="button"
            onClick={() => setHidePass((value) => !value)}
            aria-label={
              hidePass ? t("auth.showPassword") : t("auth.hidePassword")
            }
            className="grid size-8 cursor-pointer place-items-center text-[#8d8d98]"
          >
            {hidePass ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        </label>

        <Link
          href={forgotHref}
          className="mx-auto -mt-0.5 py-1 text-center text-[13px] font-bold text-trust hover:underline"
        >
          {t("auth.forgotLink")}
        </Link>

        <button
          type="submit"
          disabled={busy}
          className="flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-trust px-4 text-base font-extrabold text-trust-foreground transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-70 [@media(max-height:760px)]:min-h-[46px]"
        >
          {pending === "form" ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <>
              <LogIn className="size-[19px]" />
              {t("auth.submit")}
            </>
          )}
        </button>

        <p className="py-2 text-center text-sm font-semibold text-muted-foreground">
          {t("auth.noAccount")}{" "}
          <Link
            href={`/auth/register${nextQuery}`}
            className="inline-flex items-center gap-1 font-extrabold text-trust hover:underline"
          >
            {t("auth.createAccount")}
            <ArrowRight className="size-3.5" />
          </Link>
        </p>
      </form>

      <CountrySheet
        open={picking}
        onOpenChange={setPicking}
        current={country}
        onPick={pickCountry}
        countryName={countryName}
      />
    </AuthScreen>
  );
}
