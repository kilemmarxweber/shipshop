"use client";

import { useBackNav, useLeaveGuard } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { PhoneField } from "@/components/phone-field";
import {
  ContactProofField,
  proofBody,
  proofMethodOf,
  sendProofCode,
  type ProofMethod,
} from "@/components/profile/contact-proof-field";
import { clearCode } from "@/lib/code-expiry";
import { EmailClaimSheet } from "@/components/profile/email-claim-sheet";
import { ProfileAvatar } from "@/components/profile/settings-ui";
import { Input } from "@/components/ui/input";
import { ageFrom, parseBirthDate } from "@/lib/age";
import { authClient } from "@/lib/auth-client";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import {
  mediaUploadToastMessage,
  uploadCompressedMedia,
} from "@/lib/compress-media";
import { fetchJson } from "@/lib/fetch-json";
import { isValidContactPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { AccountSummary, AccountUser } from "@/lib/use-account-summary";
import { Camera, ChevronRight, Loader2, Mail, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

const FIELD = "h-12 rounded-xl border-0 bg-[rgba(127,127,140,0.12)] px-3.5 text-base";

/** « 1999-04-12 » → « 12/04/1999 ». */
const birthDateLabel = (iso: string) => iso.split("-").reverse().join("/");

/** Modifier le profil : photo, nom, e-mail, téléphone et date de naissance. */
export function EditProfileForm({
  summary,
  onSaved,
}: {
  summary: AccountSummary;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const nav = useBackNav();
  const user = summary.user;
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(
    user && !isPhoneBackedEmail(user.email) ? user.email : "",
  );
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [image, setImage] = useState(user?.image ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [proofMethod, setProofMethod] = useState<ProofMethod | null>(null);
  const [proof, setProof] = useState("");
  const temporaryPhone = user?.temporaryPhone ?? null;

  // Date de naissance : ajout ou modification ; vendeur = âge du pays (18+).
  const savedBirth = user?.birthDate ?? "";
  const [birth, setBirth] = useState(savedBirth);
  const birthLocked = Boolean(user?.birthDateVerified && savedBirth);
  const sellerMin = user?.sellerMinAge ?? 18;
  const birthDay = parseBirthDate(birth);
  const birthAge = birthDay ? ageFrom(birthDay) : null;
  const birthTooYoung =
    summary.isSeller && birthAge !== null && birthAge < sellerMin;
  const birthWarn = birthTooYoung || (birth !== "" && birthAge === null);
  const years = birthAge === null ? "" : `${birthAge} an${birthAge > 1 ? "s" : ""}`;
  const birthHelp = birthTooYoung
    ? `${years} : il faut au moins ${sellerMin} ans pour vendre.`
    : birthAge !== null
      ? `${years}${summary.isSeller ? ` · vendeur : ${sellerMin} ans minimum` : ""}.`
      : birth
        ? "Cette date n’est pas valide."
        : summary.isSeller
          ? `Vendeur : ${sellerMin} ans minimum. Les autres ne la voient pas.`
          : "Sert aux règles d’âge. Les autres ne la voient pas.";

  useLeaveGuard({
    dirty:
      name !== (user?.name ?? "") ||
      email !== (user && !isPhoneBackedEmail(user.email) ? user.email : "") ||
      phone !== (user?.phone ?? "") ||
      image !== (user?.image ?? null) ||
      birth !== savedBirth,
    busy: saving || uploading,
  });

  function leave() {
    if (nav) nav.leave("/profile/settings/account");
    else router.push("/profile/settings/account");
  }

  async function pickAvatar(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choisis une image (JPG, PNG, WebP…)");
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadCompressedMedia(file, "avatar");
      if (uploaded.kind !== "image") {
        toast.error("Seules les images sont acceptées pour le profil");
        return;
      }
      setImage(uploaded.url);
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function save() {
    const nextName = name.trim();
    const nextEmail = email.trim().toLowerCase();
    const nextPhone = phone.trim();
    if (nextName.length < 2) {
      toast.error("Nom trop court");
      return;
    }
    if (nextEmail && !nextEmail.includes("@")) {
      toast.error(t("auth.emailInvalid"));
      return;
    }
    if (nextPhone && !isValidContactPhone(nextPhone)) {
      toast.error(t("auth.phoneInvalid"));
      return;
    }
    const birthChanged = !birthLocked && birth !== savedBirth;
    if (birthChanged && !birthDay) {
      toast.error(
        birth ? t("auth.birthDateInvalid") : "La date de naissance ne peut pas être effacée.",
      );
      return;
    }
    if (birthChanged && birthTooYoung) {
      toast.error(`Il faut au moins ${sellerMin} ans pour vendre sur Kwetu Shop.`);
      return;
    }
    setSaving(true);
    if (birthChanged) {
      // D'abord la date : refusée par le serveur, rien d'autre n'est modifié.
      const saved = await fetchJson<{ error?: string }>("/api/account/birth-date", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dateOfBirth: birth }),
      });
      if (!saved.res.ok) {
        setSaving(false);
        toast.error(saved.data?.error ?? t("auth.birthDateFailed"));
        return;
      }
    }
    const { res, data } = await fetchJson<{ error?: string; user?: AccountUser; review?: string }>(
      "/api/profile",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: nextName,
          ...(nextEmail && !summary.needsEmail ? { email: nextEmail } : {}),
          phone: nextPhone || null,
          ...(image && image !== user?.image ? { image } : {}),
          ...proofBody(proofMethod, proof),
        }),
      },
    );
    if (!res.ok || !data?.user) {
      if (birthChanged) await onSaved().catch(() => undefined);
      setSaving(false);
      const asked = proofMethodOf(data);
      if (asked) {
        setProofMethod(asked);
        if (asked === "code" && !proofMethod) void sendProofCode();
      }
      toast.error(data?.error ?? "Échec enregistrement");
      return;
    }
    // La session (en-tête, avatar) suit ; la base est déjà à jour sinon.
    await authClient
      .updateUser({ name: data.user.name, image: data.user.image })
      .catch(() => undefined);
    await onSaved().catch(() => undefined);
    setSaving(false);
    clearCode("contact-change");
    toast.success(data.review ?? "Profil mis à jour");
    leave();
  }

  return (
    <form
      className="flex flex-col gap-2.5 rounded-[14px] bg-card p-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void pickAvatar(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        className="flex cursor-pointer items-center gap-3 self-start rounded-xl py-1 pr-3 text-left"
      >
        <span className="relative">
          <ProfileAvatar
            name={name || "?"}
            image={image}
            className="size-16 text-2xl"
          />
          <span className="absolute -right-0.5 -bottom-0.5 grid size-6 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground">
            {uploading ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Camera className="size-3" />
            )}
          </span>
        </span>
        <span>
          <span className="block text-sm font-bold">Photo de profil</span>
          <span className="block text-xs text-muted-foreground">
            {uploading ? "Envoi…" : "JPG, PNG, WebP"}
          </span>
        </span>
      </button>

      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nom"
        aria-label="Nom"
        autoComplete="name"
        className={FIELD}
      />
      {summary.needsEmail ? (
        <button
          type="button"
          onClick={() => setClaimOpen(true)}
          className="flex h-12 cursor-pointer items-center gap-2.5 rounded-xl bg-[rgba(127,127,140,0.12)] px-3.5 text-left"
        >
          <Mail className="size-[18px] text-primary" />
          <span className="flex-1 text-sm font-bold">
            Ajouter et vérifier mon e-mail
          </span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      ) : (
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t("auth.emailOptional")}
          aria-label="E-mail"
          autoComplete="email"
          className={FIELD}
        />
      )}
      <PhoneField
        id="profile-phone"
        label={temporaryPhone ? "Ton vrai numéro WhatsApp" : t("auth.phone")}
        value={phone}
        onChange={setPhone}
        required={false}
        autoComplete="tel"
      />
      {temporaryPhone ? (
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          Numéro provisoire : {temporaryPhone}. Il ne permet ni de te connecter
          ni de te joindre. Entre le tien avec l’indicatif.
        </p>
      ) : null}
      {summary.contactReview ? (
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          En attente de validation par Kwetu Shop :{" "}
          {[
            summary.contactReview.email,
            summary.contactReview.phone === null ? "numéro retiré" : summary.contactReview.phone,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
      ) : null}
      {birthLocked ? (
        <p className="flex items-start gap-2.5 rounded-xl bg-[rgba(127,127,140,0.12)] px-3.5 py-3 text-[13px] leading-[18px]">
          <ShieldCheck aria-hidden className="size-[18px] shrink-0 text-trust" />
          Date de naissance : {birthDateLabel(savedBirth)}, vérifiée avec ta
          pièce d’identité. Pour la corriger, contacte le support.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="profile-birth-date"
            className="text-[13px] font-semibold text-muted-foreground"
          >
            {t("auth.birthDate")}
          </label>
          <Input
            id="profile-birth-date"
            type="date"
            autoComplete="bday"
            min="1900-01-01"
            value={birth}
            onChange={(e) => setBirth(e.target.value)}
            aria-invalid={birthWarn || undefined}
            aria-describedby="profile-birth-date-help"
            className={cn(FIELD, "[color-scheme:light] dark:[color-scheme:dark]")}
          />
          <p
            id="profile-birth-date-help"
            className={cn(
              "text-[13px] leading-[18px]",
              birthWarn ? "text-[#EF4444]" : "text-muted-foreground",
            )}
          >
            {birthHelp}
          </p>
          {savedBirth ? (
            <p className="text-xs leading-4 text-muted-foreground">
              Modifiable 2 fois par an. Une fois ton identité vendeur vérifiée,
              seul le support peut la corriger.
            </p>
          ) : null}
        </div>
      )}
      {proofMethod ? (
        <ContactProofField method={proofMethod} value={proof} onChange={setProof} className={FIELD} />
      ) : null}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={leave}
          className="flex-1 cursor-pointer rounded-[14px] border border-[rgba(127,127,140,0.22)] py-3 font-extrabold"
        >
          Annuler
        </button>
        <button
          type="submit"
          disabled={saving || uploading}
          className="flex-1 cursor-pointer rounded-[14px] bg-[#FF7A00] px-[18px] py-3.5 font-extrabold text-white disabled:opacity-60"
        >
          {saving ? "…" : "Enregistrer"}
        </button>
      </div>
      <EmailClaimSheet
        open={claimOpen}
        provider={summary.claimProvider}
        onClose={() => setClaimOpen(false)}
        onDone={() => void onSaved()}
      />
    </form>
  );
}
