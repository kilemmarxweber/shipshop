"use client";

import { useState } from "react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { mapAuthError } from "@/lib/auth-errors";
import { emailFromPhone, registerSchema } from "@/lib/auth-register";
import { useDeviceCountryIso } from "@/lib/device-country";
import { usePageMediaHold } from "@/lib/page-media-session";
import {
  isValidContactPhone,
  looksLikeEmail,
  looksLikeEmailInput,
} from "@/lib/phone";
import { showWelcome } from "@/lib/welcome";
import { BirthDateField } from "@/components/birth-date-field";
import { useI18n } from "@/components/i18n-provider";
import { PhoneField } from "@/components/phone-field";
import { TermsCheckbox } from "@/components/terms-consent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  onSuccess?: () => void;
  /** Ouvert dans une feuille par-dessus le mur : son et vidéos en pause. */
  holdMedia?: boolean;
};

export function AuthInline({ onSuccess, holdMedia = false }: Props) {
  const { t } = useI18n();
  usePageMediaHold(holdMedia);
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const deviceIso = useDeviceCountryIso();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [triedTerms, setTriedTerms] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "up") {
      const parsed = registerSchema.safeParse({
        name,
        email,
        phone,
        birthDate,
        password,
      });
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path[0];
        toast.error(
          field === "name"
            ? t("auth.nameInvalid")
            : field === "email"
              ? t("auth.emailInvalid")
              : field === "phone"
                ? t("auth.phoneInvalid")
                : field === "birthDate"
                  ? t("auth.birthDateInvalid")
                  : t("auth.registerFailed"),
        );
        return;
      }
      if (!acceptedTerms) {
        setTriedTerms(true);
        toast.error(t("auth.termsRequired"));
        return;
      }
      setLoading(true);
      const account = {
        name: parsed.data.name,
        email: parsed.data.email || emailFromPhone(parsed.data.phone),
        password: parsed.data.password,
        phone: parsed.data.phone,
        dateOfBirth: parsed.data.birthDate,
        country: deviceIso,
        // Le serveur conserve la version des CGU en vigueur et la date.
        acceptedTerms: true,
      };
      const result = await authClient.signUp.email(account);
      setLoading(false);
      if (result.error) {
        toast.error(mapAuthError(result.error, t, t("auth.registerFailed")));
        return;
      }
      showWelcome({ name: account.name, noPhone: false });
      onSuccess?.();
      return;
    }

    const id = identifier.trim();
    if (looksLikeEmailInput(id)) {
      if (!looksLikeEmail(id)) {
        toast.error(t("auth.failed"));
        return;
      }
    } else if (!isValidContactPhone(id)) {
      toast.error(t("auth.phoneInvalid"));
      return;
    }
    setLoading(true);
    const result = await authClient.signIn.email({
      email: id,
      password,
    });
    setLoading(false);
    if (result.error) {
      toast.error(mapAuthError(result.error, t, t("auth.failed")));
      return;
    }
    toast.success(t("auth.welcome"));
    onSuccess?.();
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <p className="text-sm font-semibold">{t("buy.loginTitle")}</p>
      <p className="text-xs text-muted-foreground">{t("buy.loginHint")}</p>
      {mode === "up" ? (
        <>
          <div className="space-y-1">
            <Label htmlFor="auth-inline-name">{t("auth.name")}</Label>
            <Input
              id="auth-inline-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 bg-surface-2"
            />
          </div>
          <PhoneField
            id="auth-inline-phone"
            label={t("auth.phone")}
            value={phone}
            onChange={setPhone}
            required
            autoComplete="tel"
          />
          <BirthDateField
            id="auth-inline-birth-date"
            value={birthDate}
            onChange={setBirthDate}
            className="bg-surface-2"
          />
          <div className="space-y-1">
            <Label htmlFor="auth-inline-email">{t("auth.emailOptional")}</Label>
            <Input
              id="auth-inline-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 bg-surface-2"
            />
          </div>
        </>
      ) : (
        <PhoneField
          id="auth-inline-id"
          label={t("auth.identifier")}
          value={identifier}
          onChange={setIdentifier}
          required
          emailOrPhone
        />
      )}
      <div className="space-y-1">
        <Label htmlFor="auth-inline-password">{t("auth.password")}</Label>
        <Input
          id="auth-inline-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="h-11 bg-surface-2"
        />
      </div>
      {mode === "up" ? (
        <TermsCheckbox
          id="auth-inline-terms"
          checked={acceptedTerms}
          onCheckedChange={setAcceptedTerms}
          invalid={triedTerms}
        />
      ) : null}
      <Button
        type="submit"
        disabled={loading}
        className="h-12 w-full font-bold"
      >
        {loading
          ? t("auth.submitting")
          : mode === "up"
            ? t("auth.registerSubmit")
            : t("auth.submit")}
      </Button>
      <button
        type="button"
        className="w-full text-center text-xs text-primary"
        onClick={() => setMode((m) => (m === "in" ? "up" : "in"))}
      >
        {mode === "in" ? t("auth.createAccount") : t("auth.hasAccount")}
      </button>
    </form>
  );
}
