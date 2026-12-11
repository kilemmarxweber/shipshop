"use client";

import { AppearanceSettings } from "@/components/appearance-settings";
import { usePageBack } from "@/components/back-nav-context";
import { EventTicketSettings } from "@/components/event-ticket-settings";
import {
    AccountBadges,
    type BadgeRow,
} from "@/components/growth/account-badges";
import { useI18n } from "@/components/i18n-provider";
import { GoLiveCard } from "@/components/live/go-live-card";
import { PageLoader } from "@/components/page-loader";
import { PhoneField } from "@/components/phone-field";
import { ScrollAdSettings } from "@/components/scroll-ad-settings";
import { ShopHoursSettings } from "@/components/shop-hours-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import {
    mediaUploadToastMessage,
    uploadCompressedMedia,
} from "@/lib/compress-media";
import { fetchJson } from "@/lib/fetch-json";
import {
    parseCurrency,
    walletCents,
    type AppCurrency,
    type WalletBalances,
} from "@/lib/money";
import {
    ORDER_UPDATED_EVENT,
    ORDER_UPDATED_STORAGE_KEY,
} from "@/lib/order-events";
import { orderStatusLabel } from "@/lib/order-status-label";
import { isValidContactPhone } from "@/lib/phone";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { notifyWalletUpdated, WALLET_UPDATED_EVENT } from "@/lib/wallet-events";
import {
  BadgeCheck,
  Bell,
  Camera,
  ChevronRight,
  Heart,
  LogOut,
  Pencil,
  Phone,
  ShoppingCart,
  Store,
  Trash2,
  Trophy,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Order = {
  id: string;
  amountCents: number;
  totalCents?: number;
  shippingCents?: number;
  status: string;
  fulfillmentType?: string;
  createdAt: string;
  product: { title: string; images: string[] };
  shop: { name: string };
};

type ProfileUser = {
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
};

type Period = "7d" | "30d" | "90d" | "all";
type Tab = "active" | "history";
type KycStatus = "NONE" | "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";
type KycSummary = {
  status: KycStatus;
  rejectReason: string | null;
};

const IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export default function ProfilePage() {
  const { session, isPending, allowed } = useRequireSession();
  const { t } = useI18n();
  usePageBack({ fallbackHref: "/" });
  const userId = session?.user?.id;
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"buyer" | "seller">("buyer");
  const [orders, setOrders] = useState<Order[]>([]);
  const [balance, setBalance] = useState(0);
  const [walletCurrency, setWalletCurrency] = useState<AppCurrency>("USD");
  const [cartCount, setCartCount] = useState(0);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileUser | null>(null);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  const [phoneDraft, setPhoneDraft] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [period, setPeriod] = useState<Period>("30d");
  const [tab, setTab] = useState<Tab>("active");
  const [kyc, setKyc] = useState<KycSummary | null>(null);
  const [kycReady, setKycReady] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [badges, setBadges] = useState<BadgeRow[]>([]);

  function applyProfile(user: ProfileUser) {
    setProfile(user);
    setNameDraft(user.name);
    setEmailDraft(isPhoneBackedEmail(user.email) ? "" : user.email);
    setPhoneDraft(user.phone ?? "");
  }

  async function refreshCommerce(opts?: { quiet?: boolean }) {
    const [ordersRes, walletRes, cartRes] = await Promise.all([
      fetchJson<{ orders?: Order[]; error?: string }>(
        `/api/orders?period=${period}&status=${tab}`,
      ),
      fetchJson<{ wallet?: WalletBalances }>("/api/wallet"),
      fetchJson<{ count?: number }>("/api/cart"),
    ]);
    if (!ordersRes.res.ok && !opts?.quiet) {
      toast.error(
        ordersRes.data?.error ?? "Impossible de charger tes commandes",
      );
    }
    const list = ordersRes.data?.orders ?? [];
    list.sort((a, b) =>
      a.status === "AWAITING_CONFIRM"
        ? -1
        : b.status === "AWAITING_CONFIRM"
          ? 1
          : 0,
    );
    setOrders(list);
    const w = walletRes.data?.wallet;
    const code = parseCurrency(w?.currency);
    setWalletCurrency(code);
    setBalance(w ? walletCents(w, code) : 0);
    setCartCount(cartRes.data?.count ?? 0);
  }

  async function refreshAccount() {
    setKycReady(false);
    try {
      const [profileRes, kycRes, growth] = await Promise.all([
        fetchJson<{ user?: ProfileUser }>("/api/profile"),
        fetchJson<{ kyc?: KycSummary | null; isOwner?: boolean }>("/api/kyc"),
        fetchJson<{ badges?: BadgeRow[] }>("/api/growth/me"),
      ]);
      if (profileRes.data?.user) {
        applyProfile(profileRes.data.user);
      }
      setKyc(kycRes.data?.kyc ?? null);
      setIsOwner(Boolean(kycRes.data?.isOwner));
      setBadges(growth.data?.badges ?? []);
    } finally {
      setKycReady(true);
    }
  }

  useEffect(() => {
    if (!userId) {
      setKycReady(false);
      setKyc(null);
      return;
    }
    void refreshAccount().catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void refreshCommerce().catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (tab !== "active") return;
      void refreshCommerce({ quiet: true }).catch(() => undefined);
    }, 5000);
    const onShow = () => {
      if (document.visibilityState === "visible") {
        void refreshCommerce({ quiet: true }).catch(() => undefined);
      }
    };
    const onOrders = () => {
      void refreshCommerce({ quiet: true }).catch(() => undefined);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ORDER_UPDATED_STORAGE_KEY || !event.newValue) return;
      onOrders();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener(ORDER_UPDATED_EVENT, onOrders);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener(ORDER_UPDATED_EVENT, onOrders);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId, period, tab]);

  useEffect(() => {
    const onWallet = () => {
      void refreshCommerce().catch(() => undefined);
    };
    window.addEventListener(WALLET_UPDATED_EVENT, onWallet);
    return () => window.removeEventListener(WALLET_UPDATED_EVENT, onWallet);
  }, [userId, period, tab]);

  async function syncSessionUser(patch: {
    name?: string;
    image?: string | null;
  }) {
    try {
      await authClient.updateUser(patch);
    } catch {
      // la DB est à jour même si la session cookie n'a pas sync
    }
  }

  async function onAvatarPick(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_TYPES.has(file.type) && !file.type.startsWith("image/")) {
      toast.error("Choisissez une image (JPG, PNG, WebP…)");
      return;
    }
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadCompressedMedia(file, "avatar");
      if (uploaded.kind !== "image") {
        toast.error("Seules les images sont acceptées pour le profil");
        return;
      }

      const { res, data } = await fetchJson<{
        error?: string;
        user?: ProfileUser;
      }>("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: uploaded.url }),
      });
      if (!res.ok || !data?.user) {
        toast.error(data?.error ?? "Enregistrement impossible");
        return;
      }
      applyProfile(data.user);
      await syncSessionUser({ image: data.user.image });
      toast.success("Photo de profil enregistrée");
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setUploadingAvatar(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function saveProfile() {
    const name = nameDraft.trim();
    const email = emailDraft.trim().toLowerCase();
    const phone = phoneDraft.trim();
    if (name.length < 2) {
      toast.error("Nom trop court");
      return;
    }
    if (email && !email.includes("@")) {
      toast.error(t("auth.emailInvalid"));
      return;
    }
    if (phone && !isValidContactPhone(phone)) {
      toast.error(t("auth.phoneInvalid"));
      return;
    }

    setSavingProfile(true);
    const { res, data } = await fetchJson<{
      error?: string;
      user?: ProfileUser;
    }>("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        ...(email ? { email } : {}),
        phone: phone || null,
      }),
    });
    setSavingProfile(false);
    if (!res.ok || !data?.user) {
      toast.error(data?.error ?? "Échec enregistrement");
      return;
    }
    applyProfile(data.user);
    await syncSessionUser({ name: data.user.name });
    setEditing(false);
    toast.success("Profil mis à jour");
  }

  async function cancelOrder(orderId: string) {
    setCancellingId(orderId);
    const { res, data } = await fetchJson<{
      error?: string;
      balanceCents?: number;
    }>(`/api/orders/${orderId}`, { method: "DELETE" });
    setCancellingId(null);

    if (!res.ok) {
      toast.error(data?.error ?? "Annulation impossible");
      return;
    }
    toast.success("Commande annulée — remboursement effectué");
    notifyWalletUpdated();
    await refreshCommerce();
  }

  if (isPending || !allowed || !session) {
    return <PageLoader />;
  }

  const displayName = profile?.name ?? session.user.name ?? "Utilisateur";
  const rawEmail = profile?.email ?? session.user.email ?? "";
  const displayEmail = isPhoneBackedEmail(rawEmail) ? "" : rawEmail;
  const displayPhone = profile?.phone ?? "";
  const displayImage = profile?.image ?? session.user.image ?? null;
  const kycStatus = kyc?.status ?? "NONE";
  const isPro = kycStatus === "APPROVED";

  return (
    <div className="px-4 pb-6 pt-0 md:px-8">
      <div className="relative text-center">
        <button
          type="button"
          onClick={() => authClient.signOut()}
          className="absolute right-0 top-[22px] z-10 grid size-9 cursor-pointer place-items-center rounded-full border border-primary/45 bg-primary/15 text-primary shadow-sm transition hover:bg-primary/25"
          aria-label={t("settings.logout")}
          title={t("settings.logout")}
        >
          <LogOut className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (displayImage) setZoomOpen(true);
          }}
          className={cn(
            "relative mx-auto mb-3 grid size-20 place-items-center overflow-hidden rounded-full border-2 border-border bg-trust font-heading text-2xl font-bold text-white transition",
            displayImage ? "cursor-zoom-in hover:opacity-90" : "cursor-default",
          )}
          aria-label={
            displayImage ? "Agrandir la photo de profil" : "Photo de profil"
          }
        >
          {displayImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={displayImage} alt="" className="size-full object-cover" />
          ) : (
            displayName.slice(0, 1).toUpperCase()
          )}
        </button>

        <div className="flex items-start justify-center gap-2">
          <div className="min-w-0">
            <h1 className="flex items-center justify-center gap-1.5 font-heading text-lg font-bold">
              {displayName}
              {isPro ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-trust/20 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-trust">
                  <BadgeCheck className="size-3" />
                  PRO
                </span>
              ) : null}
            </h1>
            <p className="text-xs text-muted-foreground">{displayEmail}</p>
            <p className="mt-0.5 flex items-center justify-center gap-1 text-xs text-muted-foreground">
              <Phone className="size-3 shrink-0" />
              {displayPhone || "Aucun téléphone"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              if (profile) applyProfile(profile);
            }}
            className="mt-0.5 grid size-8 cursor-pointer place-items-center rounded-full border border-border bg-muted/40 text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label="Modifier le profil"
          >
            <Pencil className="size-3.5" />
          </button>
        </div>
      </div>

      {editing && (
        <div className="mt-4 space-y-2.5 rounded-2xl border border-border bg-surface p-3 text-left">
          <p className="text-[11px] font-semibold text-muted-foreground">
            Modifier photo, nom, e-mail et contact
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => onAvatarPick(e.target.files?.[0])}
          />
          <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-2 p-2.5">
            <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-trust text-sm font-bold text-white">
              {displayImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={displayImage}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                displayName.slice(0, 1).toUpperCase()
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">Photo de profil</p>
              <p className="text-[10px] text-muted-foreground">
                JPG, PNG, WebP
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={uploadingAvatar}
              className="h-9 shrink-0 cursor-pointer gap-1.5"
              onClick={() => {
                if (fileRef.current) fileRef.current.value = "";
                fileRef.current?.click();
              }}
            >
              <Camera className="size-3.5" />
              {uploadingAvatar ? "…" : "Parcourir"}
            </Button>
          </div>
          <Input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="Nom"
            className="h-10 bg-surface-2"
          />
          <Input
            type="email"
            value={emailDraft}
            onChange={(e) => setEmailDraft(e.target.value)}
            placeholder={t("auth.emailOptional")}
            className="h-10 bg-surface-2"
          />
          <PhoneField
            id="profile-phone"
            label={t("auth.phone")}
            value={phoneDraft}
            onChange={setPhoneDraft}
            required
            autoComplete="tel"
          />
          <div className="flex gap-2 pt-1">
            <Button
              variant="ghost"
              className="h-9 flex-1 cursor-pointer"
              disabled={savingProfile || uploadingAvatar}
              onClick={() => setEditing(false)}
            >
              Annuler
            </Button>
            <Button
              className="h-9 flex-1 cursor-pointer"
              disabled={savingProfile || uploadingAvatar}
              onClick={saveProfile}
            >
              {savingProfile ? "…" : "Enregistrer"}
            </Button>
          </div>
        </div>
      )}

      {zoomOpen && displayImage && (
        <button
          type="button"
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setZoomOpen(false)}
          aria-label="Fermer l'aperçu"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={displayImage}
            alt={displayName}
            className="max-h-[85dvh] max-w-full rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </button>
      )}

      {badges.length > 0 ? (
        <div className="mt-4">
          <AccountBadges badges={badges} />
        </div>
      ) : null}

      <GoLiveCard className="mt-4" variant="profile" />

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Link
          href="/community"
          className="rounded-2xl border border-border bg-surface p-3 text-left no-underline"
        >
          <div className="flex items-start gap-2.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-muted-foreground">
              <Trophy className="size-5" />
            </div>
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-bold text-foreground">Missions & classement</p>
              <p className="text-muted-foreground">Badges, défis et ranking</p>
            </div>
          </div>
        </Link>
        <Link
          href="/kyc"
          className={cn(
            "rounded-2xl border p-3 text-left no-underline",
            !kycReady
              ? "border-border bg-surface"
              : isPro
                ? "border-trust/30 bg-trust/10"
                : kycStatus === "PENDING"
                  ? "border-amber-500/30 bg-amber-500/10"
                  : kycStatus === "REJECTED"
                    ? "border-destructive/30 bg-destructive/10"
                    : "border-border bg-surface",
          )}
        >
          <div className="flex items-start gap-2.5">
            <div
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-full",
                isPro
                  ? "bg-trust text-trust-foreground"
                  : kycStatus === "PENDING"
                    ? "bg-amber-500/20 text-amber-400"
                    : kycStatus === "REJECTED"
                      ? "bg-destructive/20 text-destructive"
                      : "bg-white/10 text-muted-foreground",
              )}
            >
              <BadgeCheck className="size-5" />
            </div>
            <div className="min-w-0 flex-1 text-xs">
              {!kycReady ? (
                <>
                  <p className="h-4 w-28 animate-pulse rounded bg-muted" />
                  <p className="mt-1.5 h-3 w-20 animate-pulse rounded bg-muted/70" />
                </>
              ) : isPro ? (
                <>
                  <p className="font-bold text-trust">Vendeur pro vérifié</p>
                  <p className="text-muted-foreground">Badge PRO actif</p>
                </>
              ) : kycStatus === "PENDING" ? (
                <>
                  <p className="font-bold text-amber-400">Dossier en revue</p>
                  <p className="text-muted-foreground">Revue en cours</p>
                </>
              ) : kycStatus === "REJECTED" ? (
                <>
                  <p className="font-bold text-destructive">Dossier refusé</p>
                  <p className="text-muted-foreground">Corriger le dossier</p>
                </>
              ) : (
                <>
                  <p className="font-bold text-foreground">
                    Devenir vendeur pro
                  </p>
                  <p className="text-muted-foreground">Badge PRO</p>
                </>
              )}
            </div>
          </div>
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-1 rounded-2xl border border-border bg-surface p-1">
        {(
          [
            ["buyer", "Achats"],
            ["seller", "Vendeur"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMode(key)}
            className={cn(
              "col-span-2 rounded-xl py-2.5 text-xs font-semibold",
              mode === key
                ? "bg-gradient-to-r from-[#ff5722] to-[#ff7a45] text-white"
                : "text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <Link
          href="/wallet"
          className="rounded-2xl border border-border bg-surface p-3"
        >
          <Wallet className="mb-1 size-4 text-trust" />
          <p className="font-heading text-lg font-extrabold">
            {formatMoney(balance, walletCurrency)}
          </p>
          <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
            {t("wallet.title")}
          </p>
          <p className="text-[10px] text-trust">{t("wallet.heldChip")}</p>
        </Link>
        <Link
          href="/tickets"
          className="rounded-2xl border border-border bg-surface p-3"
        >
          <Trophy className="mb-1 size-4 text-primary" />
          <p className="font-heading text-lg font-extrabold">QR</p>
          <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
            {t("tickets.myTickets")}
          </p>
        </Link>
        <Link
          href="/cart"
          className="rounded-2xl border border-border bg-surface p-3"
        >
          <ShoppingCart className="mb-1 size-4 text-primary" />
          <p className="font-heading text-lg font-extrabold">{cartCount}</p>
          <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
            Panier
          </p>
        </Link>
        <Link
          href={mode === "seller" ? "/shops/orders" : "/profile"}
          className="rounded-2xl border border-border bg-surface p-3"
        >
          <Store className="mb-1 size-4 text-amber-400" />
          <p className="font-heading text-lg font-extrabold">
            {mode === "seller" ? "CMD" : orders.length}
          </p>
          <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
            {mode === "seller" ? "Boutique" : "Commandes"}
          </p>
        </Link>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        {(
          [
            ["/profile/liked", "J’aime", Heart],
            ["/notifications/settings", "Notifications", Bell],
          ] as const
        ).map(([href, label, Icon]) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold"
          >
            <Icon className="size-4 text-primary" />
            <span className="flex-1">{label}</span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        ))}
      </div>

      {mode === "buyer" ? (
        <div className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-heading text-sm font-bold">Mes commandes</h2>
            <Link href="/cart" className="text-xs font-semibold text-primary">
              Voir le panier
            </Link>
          </div>

          <div className="mb-3 flex gap-1 rounded-xl border border-border bg-surface p-1">
            {(
              [
                ["active", "En cours"],
                ["history", "Historique"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  "flex-1 rounded-lg py-2 text-xs font-semibold",
                  tab === key
                    ? "bg-white/10 text-white"
                    : "text-muted-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="h-scroll mb-3 gap-1.5">
            {(
              [
                ["7d", "7 j"],
                ["30d", "30 j"],
                ["90d", "90 j"],
                ["all", "Tout"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPeriod(key)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap",
                  period === key
                    ? "bg-primary text-white"
                    : "bg-muted/40 text-muted-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <ul className="space-y-2">
            {orders.map((o) => {
              const canCancel =
                o.status !== "DELIVERED" &&
                o.status !== "PICKED_UP" &&
                o.status !== "AWAITING_CONFIRM" &&
                o.status !== "CANCELLED" &&
                o.status !== "REFUNDED" &&
                (o.status === "PAID" ||
                  o.status === "ASSIGNED" ||
                  o.status === "FULFILLING" ||
                  o.status === "READY_FOR_PICKUP");
              const total = o.totalCents ?? o.amountCents;
              return (
                <li
                  key={o.id}
                  className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3"
                >
                  <Link href={`/orders/${o.id}`} className="contents">
                    <div
                      className="size-11 rounded-xl bg-cover bg-center"
                      style={{
                        backgroundImage: `url(${o.product.images[0]})`,
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">
                        {o.product.title}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {o.shop.name} · {formatMoney(total)}
                        {o.fulfillmentType === "DELIVERY"
                          ? " · Livraison"
                          : o.fulfillmentType === "PICKUP"
                            ? " · Retrait"
                            : ""}
                      </p>
                    </div>
                  </Link>
                  <div className="flex flex-col items-end gap-1.5">
                    <Link
                      href={`/orders/${o.id}`}
                      className={cn(
                        "rounded-lg px-2 py-1 text-[10px] font-bold",
                        o.status === "PAID" && "bg-amber-500/15 text-amber-400",
                        o.status === "DELIVERED" && "bg-trust/15 text-trust",
                        o.status === "PICKED_UP" && "bg-trust/15 text-trust",
                        o.status === "FULFILLING" &&
                          "bg-primary/15 text-primary",
                        o.status === "OUT_FOR_DELIVERY" &&
                          "bg-primary/15 text-primary",
                        o.status === "ASSIGNED" && "bg-primary/15 text-primary",
                        o.status === "READY_FOR_PICKUP" &&
                          "bg-amber-500/15 text-amber-400",
                        o.status === "AWAITING_CONFIRM" &&
                          "bg-amber-500/15 text-amber-400",
                        o.status === "FAILED" &&
                          "bg-destructive/15 text-destructive",
                        o.status === "REFUNDED" &&
                          "bg-muted/40 text-muted-foreground",
                        o.status === "CANCELLED" &&
                          "bg-muted/40 text-muted-foreground",
                      )}
                    >
                      {orderStatusLabel(t, o.status)}
                    </Link>
                    {canCancel && tab === "active" && (
                      <button
                        type="button"
                        disabled={cancellingId === o.id}
                        onClick={() => cancelOrder(o.id)}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                        {cancellingId === o.id ? "…" : "Annuler"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
            {orders.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Aucune commande
              </p>
            )}
          </ul>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-col gap-2">
            {(
              [
                ["/shops/products", "Mes produits (prix, stock…)"],
                ["/shops/orders", "Commandes & livreurs"],
                ["/community", "Communauté & badges"],
                ["/creator", "Studio créateur"],
                ["/live", "Voir les lives en cours"],
                ["/shops/reports", "Rapports & statistiques"],
                ["/courier", "Espace livreur"],
                ["/shops/contacts", "Contacts (acheteurs, abonnés, invités)"],
                ...(isOwner
                  ? ([
                      [
                        "/shops/messaging",
                        "Messages / Config Klambo / SMS / Infobip",
                      ],
                      ["/shops/admin/products", "Modération produits (tout)"],
                      ["/shops/admin/vendors", "Vendeurs & clients"],
                      ["/shops/admin/ledger", "Ledger paiements"],
                      ["/shops/admin/attention", "KPI attention"],
                      ["/shops/admin/campaigns", "Stories partenaires"],
                      ["/shops/admin/challenges", "Challenges"],
                      ["/shops/admin/expansion", "Playbook expansion"],
                      ["/shops/admin/content", "Contenu (Système / Sanity)"],
                      ["/shops/kyc", "Revue KYC"],
                      ["/shops/admin/moderation", "Modération NSFW"],
                      ["/shops/admin/security", "Security Center"],
                    ] as const)
                  : []),
                ["/shops", isOwner ? "Toutes les boutiques" : "Mes boutiques"],
                ["/publish", "Publier un produit"],
                ["/onboarding", "Créer une boutique"],
              ] as const
            ).map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-border bg-surface text-sm font-medium text-foreground no-underline transition-colors duration-150 hover:border-primary/50 hover:bg-primary/10 hover:text-primary active:border-primary active:bg-primary/15 active:text-primary"
              >
                {label}
              </Link>
            ))}
          </div>
          {isOwner ? <ScrollAdSettings /> : null}
          {isOwner ? <EventTicketSettings /> : null}
        </>
      )}

      <ShopHoursSettings />

      <AppearanceSettings />

      <div className="mt-6 flex flex-col gap-2">
        {(
          [
            ["/legal/confidentialite", t("settings.privacy")],
            ["/help/vendeur", t("settings.helpVendor")],
            ["/help/vendeur/shiprewards", t("settings.shiprewards")],
            ["/legal/cgu", t("settings.terms")],
            ["/legal/suppression-donnees", t("settings.deleteAccount")],
          ] as const
        ).map(([href, label]) => (
          <Link
            key={href}
            href={href}
            className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-border bg-surface text-sm font-medium text-foreground no-underline transition-colors duration-150 hover:border-primary/50 hover:bg-primary/10 hover:text-primary active:border-primary active:bg-primary/15 active:text-primary"
          >
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}
