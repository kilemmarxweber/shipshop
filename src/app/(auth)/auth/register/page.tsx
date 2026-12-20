"use client";

import {
  AUTH_BOX,
  AUTH_INPUT,
  AuthField,
  AuthScreen,
  CountrySheet,
  MIN_PASSWORD,
  PasswordMeter,
  PhoneBox,
  passwordMissing,
  passwordScore,
  useCountryName,
} from "@/components/auth-screen";
import { useBackNav } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { TermsCheckbox } from "@/components/terms-consent";
import { parseBirthDate } from "@/lib/age";
import { authClient } from "@/lib/auth-client";
import { mapAuthError } from "@/lib/auth-errors";
import { emailFromPhone } from "@/lib/auth-register";
import { useDeviceCountryIso } from "@/lib/device-country";
import {
  DEFAULT_DIAL,
  composePhone,
  countryByDial,
  countryByIso,
  keepsLeadingZero,
  looksLikeEmail,
  nationalDigits,
  normalizeAccountPhone,
  splitPhone,
  type CountryDial,
} from "@/lib/phone";
import { safeNextPath } from "@/lib/safe-next";
import { cn } from "@/lib/utils";
import { showWelcome } from "@/lib/welcome";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Création de compte, comme l'écran de l'app : champs titrés (nom, téléphone,
 * e-mail, naissance, mot de passe), jauge de force en 4 segments, CGU à lire
 * avant de cocher, puis « S'inscrire ». Téléphone, e-mail ou les deux.
 */
export default function RegisterPage() {
  const router = useRouter();
  const nav = useBackNav();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get("next");
  const next = safeNextPath(rawNext);
  const { t, locale } = useI18n();
  const countryName = useCountryName(locale);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // Indicatif : pays choisi, sinon celui de l'appareil, sinon la RDC.
  const deviceIso = useDeviceCountryIso();
  const [pickedIso, setPickedIso] = useState<string | null>(null);
  const country =
    countryByIso(pickedIso ?? deviceIso) ?? countryByDial(DEFAULT_DIAL);
  const [national, setNational] = useState("");
  const [picking, setPicking] = useState(false);
  const [birthDate, setBirthDate] = useState("");
  const [password, setPassword] = useState("");
  const [hidePass, setHidePass] = useState(true);
  const [loading, setLoading] = useState(false);
  const [phoneTaken, setPhoneTaken] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [triedTerms, setTriedTerms] = useState(false);

  const phone = composePhone(country.dial, national);
  const nextQuery = rawNext ? `?next=${encodeURIComponent(next)}` : "";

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

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const mail = email.trim().toLowerCase();
    if (name.trim().length < 2) {
      toast.error(t("auth.nameInvalid"));
      return;
    }
    if (!national && !mail) {
      toast.error(t("auth.contactRequired"));
      return;
    }
    if (national && national.length < country.min) {
      toast.error(
        t("auth.phoneTooShort")
          .replace("{country}", countryName(country))
          .replace("{n}", String(country.min)),
      );
      return;
    }
    if (national && !normalizeAccountPhone(phone, country.iso)) {
      toast.error(t("auth.phoneInvalid"));
      return;
    }
    if (mail && !looksLikeEmail(mail)) {
      toast.error(t("auth.emailInvalid"));
      return;
    }
    if (!parseBirthDate(birthDate)) {
      toast.error(t("auth.birthDateInvalid"));
      return;
    }
    if (password.length < MIN_PASSWORD) {
      toast.error(t("auth.passwordShort").replace("{n}", String(MIN_PASSWORD)));
      return;
    }
    if (!acceptedTerms) {
      setTriedTerms(true);
      toast.error(t("auth.termsRequired"));
      return;
    }
    setPhoneTaken(false);
    setLoading(true);
    const account = {
      name: name.trim(),
      // Sans e-mail : adresse technique tirée du numéro. Sans numéro : le
      // serveur attribue un WhatsApp provisoire du pays choisi.
      email: mail || emailFromPhone(phone),
      password,
      phone,
      dateOfBirth: birthDate,
      country: country.iso,
      // Le serveur conserve la version des CGU en vigueur et la date.
      acceptedTerms: true,
    };
    const { error } = await authClient.signUp.email(account);
    setLoading(false);
    if (error) {
      if (error.code === "PHONE_TAKEN") {
        setPhoneTaken(true);
      }
      toast.error(mapAuthError(error, t, t("auth.registerFailed")));
      return;
    }
    showWelcome({ name: account.name, noPhone: !national });
    router.push(next);
    router.refresh();
  }

  const score = passwordScore(password);
  const strength =
    score === 0
      ? null
      : password.length < MIN_PASSWORD
        ? {
            color: "text-[#EF4444]",
            bar: "bg-[#EF4444]",
            label: t("auth.pwTooShort").replace("{n}", String(MIN_PASSWORD)),
          }
        : score === 1
          ? { color: "text-[#EF4444]", bar: "bg-[#EF4444]", label: t("auth.pwWeak") }
          : score === 2
            ? { color: "text-primary", bar: "bg-primary", label: t("auth.pwFair") }
            : score === 3
              ? { color: "text-trust", bar: "bg-trust", label: t("auth.pwGood") }
              : { color: "text-trust", bar: "bg-trust", label: t("auth.pwStrong") };
  const missing = passwordMissing(password);
  const tip =
    password.length >= MIN_PASSWORD && score < 4
      ? [
          missing.letterCase ? t("auth.pwTipCase") : null,
          missing.digit ? t("auth.pwTipDigit") : null,
          missing.symbol ? t("auth.pwTipSymbol") : null,
        ]
          .filter(Boolean)
          .join(", ")
      : "";
  const contactHint =
    !national && email.trim()
      ? t("auth.contactHintEmailOnly").replace("{dial}", country.dial)
      : t("auth.contactHint");

  return (
    <AuthScreen onClose={close}>
      <form
        onSubmit={onSubmit}
        noValidate
        className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-2 py-2 [@media(max-height:760px)]:gap-1.5"
      >
        <div className="mb-0.5 flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-extrabold tracking-tight [@media(max-height:760px)]:text-[21px]">
            {t("auth.registerHeading")}
          </h1>
          <p className="text-[13px] font-medium text-muted-foreground [@media(max-height:720px)]:hidden">
            {t("auth.registerLead")}
          </p>
        </div>

        <AuthField label={t("auth.name")} htmlFor="register-name">
          <div className={AUTH_BOX}>
            <input
              id="register-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("auth.namePlaceholder")}
              autoComplete="name"
              autoCapitalize="words"
              className={AUTH_INPUT}
            />
          </div>
        </AuthField>

        <AuthField
          label={t("auth.phone")}
          htmlFor="register-phone"
          aside={
            national
              ? `${national.length}/${country.max} · ${
                  keepsLeadingZero(country.dial)
                    ? t("auth.withZero")
                    : t("auth.withoutZero")
                }`
              : null
          }
        >
          <PhoneBox
            id="register-phone"
            country={country}
            countryLabel={countryName(country)}
            value={national}
            onChange={onPhoneChange}
            onOpenCountries={() => setPicking(true)}
            placeholder={t("auth.phoneDigits").replace(
              "{n}",
              String(country.min),
            )}
          />
        </AuthField>

        <AuthField label={t("auth.email")} htmlFor="register-email">
          <div className={AUTH_BOX}>
            <input
              id="register-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t("auth.emailPlaceholder").replace(/\s+/g, " ")}
              className={AUTH_INPUT}
            />
          </div>
        </AuthField>
        <p className="-mt-0.5 text-[11.5px] leading-[15px] text-muted-foreground">
          {contactHint}
        </p>

        <AuthField label={t("auth.birthDate")} htmlFor="register-birth-date">
          <div className={AUTH_BOX}>
            <input
              id="register-birth-date"
              type="date"
              required
              autoComplete="bday"
              min="1900-01-01"
              value={birthDate}
              onChange={(event) => setBirthDate(event.target.value)}
              className={cn(AUTH_INPUT, "[color-scheme:light] dark:[color-scheme:dark]")}
            />
          </div>
        </AuthField>
        {birthDate ? (
          <p className="-mt-0.5 text-[11.5px] leading-[15px] text-muted-foreground">
            {t("auth.birthDateHint")}
          </p>
        ) : null}

        <AuthField
          label={t("auth.password")}
          htmlFor="register-password"
          aside={
            strength ? (
              <>
                <span className={cn("font-extrabold", strength.color)}>
                  {strength.label}
                </span>
                {tip ? ` · ${t("auth.pwTip").replace("{what}", tip)}` : null}
              </>
            ) : null
          }
        >
          <div className={AUTH_BOX}>
            <input
              id="register-password"
              type={hidePass ? "password" : "text"}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("auth.passwordMinPlaceholder").replace(
                "{n}",
                String(MIN_PASSWORD),
              )}
              className={AUTH_INPUT}
            />
            <button
              type="button"
              onClick={() => setHidePass((value) => !value)}
              aria-label={
                hidePass ? t("auth.showPassword") : t("auth.hidePassword")
              }
              className="grid size-8 cursor-pointer place-items-center text-muted-foreground"
            >
              {hidePass ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
            </button>
          </div>
        </AuthField>
        <PasswordMeter
          score={score}
          colorClass={strength?.bar ?? "bg-trust"}
          label={strength?.label ?? t("auth.password")}
        />

        <TermsCheckbox
          id="register-terms"
          checked={acceptedTerms}
          onCheckedChange={setAcceptedTerms}
          invalid={triedTerms}
        />
        {phoneTaken ? (
          <div className="rounded-xl border border-primary/35 bg-primary/10 p-3 text-xs">
            <p className="font-semibold text-primary">{t("auth.phoneTaken")}</p>
            <p className="mt-1 text-muted-foreground">
              {t("auth.phoneTakenHelp")}
            </p>
            <Link
              href={`/auth/forgot-password?identifier=${encodeURIComponent(phone)}`}
              className="mt-2 inline-flex text-sm font-semibold text-primary underline"
            >
              {t("auth.goForgotPassword")}
            </Link>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="mt-1 flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full bg-gradient-to-r from-[#FF6600] to-[#FF8A3D] px-4 text-base font-extrabold text-[#111] transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-70"
        >
          {loading ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            t("auth.registerSubmit")
          )}
        </button>

        <p className="py-2 text-center text-sm font-semibold text-muted-foreground">
          {t("auth.hasAccount")}{" "}
          <Link
            href={`/auth/login${nextQuery}`}
            className="font-extrabold text-trust hover:underline"
          >
            {t("auth.submit")}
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
