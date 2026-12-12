"use client";

import { useBackNav } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { PhoneField } from "@/components/phone-field";
import { EmailClaimSheet } from "@/components/profile/email-claim-sheet";
import { ProfileAvatar } from "@/components/profile/settings-ui";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import {
  mediaUploadToastMessage,
  uploadCompressedMedia,
} from "@/lib/compress-media";
import { fetchJson } from "@/lib/fetch-json";
import { isValidContactPhone } from "@/lib/phone";
import type { AccountSummary, AccountUser } from "@/lib/use-account-summary";
import { Camera, ChevronRight, Loader2, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

const FIELD = "h-12 rounded-xl border-0 bg-[rgba(127,127,140,0.12)] px-3.5 text-base";

/** Modifier le profil : photo, nom, e-mail (ou vérification) et téléphone. */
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
  const temporaryPhone = user?.temporaryPhone ?? null;

  function leave() {
    if (nav) nav.goBack("/profile/settings");
    else router.push("/profile/settings");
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
    setSaving(true);
    const { res, data } = await fetchJson<{ error?: string; user?: AccountUser }>(
      "/api/profile",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: nextName,
          ...(nextEmail && !summary.needsEmail ? { email: nextEmail } : {}),
          phone: nextPhone || null,
          ...(image && image !== user?.image ? { image } : {}),
        }),
      },
    );
    if (!res.ok || !data?.user) {
      setSaving(false);
      toast.error(data?.error ?? "Échec enregistrement");
      return;
    }
    // La session (en-tête, avatar) suit ; la base est déjà à jour sinon.
    await authClient
      .updateUser({ name: data.user.name, image: data.user.image })
      .catch(() => undefined);
    await onSaved().catch(() => undefined);
    setSaving(false);
    toast.success("Profil mis à jour");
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
