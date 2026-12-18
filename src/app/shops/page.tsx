"use client";

import { usePageBack } from "@/components/back-nav-context";
import { CurrencyPicker } from "@/components/currency-picker";
import {
    KinshasaAddressForm,
    type AddressState,
} from "@/components/kinshasa-address-form";
import { ShopBrand } from "@/components/shop-brand";
import { ShopFxRateField } from "@/components/shop-fx-rate-field";
import {
    EMPTY_SOCIAL_DRAFT,
    ShopSocialFields,
    socialDraftFromUrls,
    socialPayloadFromDraft,
    type ShopSocialDraft,
} from "@/components/shop-social-fields";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import { uploadCompressedMedia } from "@/lib/compress-media";
import { fetchJson } from "@/lib/fetch-json";
import {
  clearPaymentIdempotencyKey,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { DEFAULT_FX, parseCurrency, type AppCurrency } from "@/lib/money";
import { cn } from "@/lib/utils";
import { KeyRound, Pencil, Plus, Radio, Search, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Shop = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl?: string | null;
  currency?: string;
  fxCdfPerUsd?: number;
  fxKwPerUsd?: number;
  isActive?: boolean;
  owner?: { id: string; name: string; email: string } | null;
  _count?: { products: number };
  proUntil?: string | null;
  tiktokUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  xUrl?: string | null;
};

type Org = { id: string; name: string; slug: string };

type OrgMember = {
  id: string;
  role: string;
  userId: string;
  shopCount: number;
  kind: "vendor" | "buyer";
  isMe?: boolean;
  liveAccessGranted?: boolean;
  user: { id: string; name: string; email: string; phone?: string | null };
};

export default function ShopsPage() {
  const { data: session } = authClient.useSession();
  usePageBack({ fallbackHref: "/profile" });
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>("");
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopName, setShopName] = useState("");
  const [shopLogoUrl, setShopLogoUrl] = useState<string | null>(null);
  const [shopCurrency, setShopCurrency] = useState<AppCurrency>("USD");
  const [shopFxCdf, setShopFxCdf] = useState(DEFAULT_FX.cdfPerUsd);
  const [shopFxConfirmed, setShopFxConfirmed] = useState(false);
  const [shopAddress, setShopAddress] = useState<AddressState>({
    city: "Kinshasa",
    commune: "",
    quartier: "",
    avenue: "",
    parcelle: "",
  });
  const [fxDrafts, setFxDrafts] = useState<Record<string, number>>({});
  const [fxSavingId, setFxSavingId] = useState<string | null>(null);
  const [createSocials, setCreateSocials] =
    useState<ShopSocialDraft>(EMPTY_SOCIAL_DRAFT);
  const [socialDrafts, setSocialDrafts] = useState<
    Record<string, ShopSocialDraft>
  >({});
  const [socialSavingId, setSocialSavingId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [memberFilter, setMemberFilter] = useState<"all" | "vendor" | "buyer">(
    "all",
  );
  const [isOwner, setIsOwner] = useState(false);
  const [isOrgOwner, setIsOrgOwner] = useState(false);
  const [roleSavingId, setRoleSavingId] = useState<string | null>(null);
  const [nameSavingId, setNameSavingId] = useState<string | null>(null);
  const [liveSavingId, setLiveSavingId] = useState<string | null>(null);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingMemberName, setEditingMemberName] = useState("");
  const [editingMemberRole, setEditingMemberRole] = useState<
    "member" | "admin"
  >("member");
  const [resetBusyId, setResetBusyId] = useState<string | null>(null);
  const [proBusyId, setProBusyId] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const [shopQuery, setShopQuery] = useState("");
  const activatedOrg = useRef<string | null>(null);

  const visibleShops = useMemo(() => {
    const needle = shopQuery.trim().toLowerCase();
    if (!needle) return shops;
    return shops.filter((shop) =>
      `${shop.name} ${shop.slug} ${shop.owner?.name ?? ""} ${shop.owner?.email ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [shops, shopQuery]);

  async function loadSeller() {
    const res = await fetch("/api/seller/onboard");
    const json = await res.json();
    if (!res.ok) return;
    if (json.organization) {
      setOrgs([json.organization]);
      setActiveOrgId(json.organization.id);
      if (activatedOrg.current !== json.organization.id) {
        activatedOrg.current = json.organization.id;
        await authClient.organization.setActive({
          organizationId: json.organization.id,
        });
      }
    }
    const kycRes = await fetch("/api/kyc");
    let platformOwner = false;
    if (kycRes.ok) {
      const kycJson = await kycRes.json();
      platformOwner = Boolean(kycJson.isOwner);
      setIsOwner(platformOwner);
    }

    const mine = await fetch("/api/shops?mine=1");
    const mineJson = await mine.json();
    if (mineJson.isPlatformOwner) {
      platformOwner = true;
      setIsOwner(true);
    }
    if (platformOwner || mineJson.isPlatformOwner) {
      setShops(mineJson.shops ?? []);
    } else if (json.shops?.length) {
      setShops(json.shops);
    } else {
      setShops(mineJson.shops ?? []);
    }

    const membersRes = await fetch("/api/org/members");
    if (membersRes.ok) {
      const membersJson = await membersRes.json();
      const list = (membersJson.members as OrgMember[]) ?? [];
      setMembers(list);
      setIsOrgOwner(Boolean(membersJson.isOwner));
      if (membersJson.isOwner) setIsOwner(true);
    }
  }

  useEffect(() => {
    if (session?.user?.id) loadSeller();
  }, [session?.user?.id]);

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="text-muted-foreground">
          Connectez-vous pour gérer vos shops
        </p>
        <Link
          href="/auth/login"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          Connexion
        </Link>
      </div>
    );
  }

  async function saveShopFx(shop: Shop) {
    const next = fxDrafts[shop.id] ?? shop.fxCdfPerUsd ?? DEFAULT_FX.cdfPerUsd;
    setFxSavingId(shop.id);
    const res = await fetch(`/api/shops/${shop.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fxCdfPerUsd: next }),
    });
    const json = await res.json();
    setFxSavingId(null);
    if (!res.ok) {
      toast.error(json.error ?? "Taux non enregistré");
      return;
    }
    toast.success("Taux du jour enregistré");
    await loadSeller();
  }

  async function createShop() {
    if (!shopFxConfirmed) {
      toast.error("Validez le taux de change avant de créer la boutique");
      return;
    }
    const res = await fetch("/api/shops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: activeOrgId || undefined,
        name: shopName,
        logoUrl: shopLogoUrl || undefined,
        currency: shopCurrency,
        fxCdfPerUsd: shopFxCdf,
        fxConfirmed: shopFxConfirmed,
        lat: shopAddress.lat ?? undefined,
        lng: shopAddress.lng ?? undefined,
        ...socialPayloadFromDraft(createSocials),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error);
      return;
    }
    toast.success("Boutique créée");
    setShopName("");
    setShopLogoUrl(null);
    setShopFxConfirmed(false);
    setShopCurrency("USD");
    setCreateSocials(EMPTY_SOCIAL_DRAFT);
    setShopAddress({
      city: "Kinshasa",
      commune: "",
      quartier: "",
      avenue: "",
      parcelle: "",
    });
    loadSeller();
  }

  async function saveShopSocials(shop: Shop) {
    const draft = socialDrafts[shop.id] ?? socialDraftFromUrls(shop);
    setSocialSavingId(shop.id);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/shops/${shop.slug}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(socialPayloadFromDraft(draft)),
      },
    );
    setSocialSavingId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Réseaux non enregistrés");
      return;
    }
    toast.success("Réseaux enregistrés");
    await loadSeller();
  }

  async function changeMemberRole(memberId: string, role: string) {
    setRoleSavingId(memberId);
    const res = await fetch("/api/org/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId, role }),
    });
    const json = await res.json();
    setRoleSavingId(null);
    if (!res.ok) {
      toast.error(json.error ?? "Rôle non modifié");
      return;
    }
    toast.success("Rôle mis à jour");
    loadSeller();
  }

  async function saveMemberProfile(memberId: string, currentRole: string) {
    const name = editingMemberName.trim();
    if (name.length < 2) {
      toast.error("Nom trop court");
      return;
    }
    setNameSavingId(memberId);
    const nameRes = await fetch("/api/org/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId, name }),
    });
    const nameJson = await nameRes.json();
    if (!nameRes.ok) {
      setNameSavingId(null);
      toast.error(nameJson.error ?? "Nom non modifié");
      return;
    }
    if (
      editingMemberRole !== currentRole &&
      (editingMemberRole === "member" || editingMemberRole === "admin")
    ) {
      const roleRes = await fetch("/api/org/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, role: editingMemberRole }),
      });
      const roleJson = await roleRes.json();
      if (!roleRes.ok) {
        setNameSavingId(null);
        toast.error(roleJson.error ?? "Nom enregistré, rôle non modifié");
        loadSeller();
        return;
      }
    }
    setNameSavingId(null);
    toast.success("Profil mis à jour");
    setEditingMemberId(null);
    loadSeller();
  }

  async function toggleMemberLiveAccess(memberId: string, liveAccess: boolean) {
    setLiveSavingId(memberId);
    const res = await fetch("/api/org/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId, liveAccess }),
    });
    const json = await res.json();
    setLiveSavingId(null);
    if (!res.ok) {
      toast.error(json.error ?? "Accès live non modifié");
      return;
    }
    toast.success(liveAccess ? "Accès live accordé" : "Accès live retiré");
    loadSeller();
  }

  /** ShipPro : confirmation, un seul envoi à la fois, même clé si on réessaie. */
  async function buyPro(shop: Shop) {
    const active = Boolean(shop.proUntil && new Date(shop.proUntil) > new Date());
    const ok = await confirm({
      title: active ? "Prolonger ShipPro de 30 jours ?" : "Activer ShipPro ?",
      description: `10 $US (convertis dans la devise de ${shop.name}) seront débités du portefeuille du propriétaire de la boutique.${active ? " Les 30 jours s'ajoutent à la date de fin actuelle." : ""}`,
      confirmLabel: active ? "Prolonger" : "Activer",
    });
    if (!ok) return;
    const intent = `shippro:${shop.id}`;
    setProBusyId(shop.id);
    const { res, data } = await fetchJson<{
      error?: string;
      proUntil?: string;
    }>(`/api/shops/${shop.slug}/pro`, {
      method: "POST",
      headers: { "Idempotency-Key": paymentIdempotencyKey(intent) },
    });
    setProBusyId(null);
    // Réponse reçue : nouvelle clé au prochain achat. Réseau coupé : on garde
    // la clé, le prochain essai ne débite pas deux fois.
    if (data) clearPaymentIdempotencyKey(intent);
    if (!res.ok) {
      toast.error(data?.error ?? "ShipPro impossible");
      return;
    }
    toast.success(
      data?.proUntil
        ? `ShipPro actif jusqu'au ${new Date(data.proUntil).toLocaleDateString("fr-FR")}`
        : "ShipPro activé 30 jours",
    );
    loadSeller();
  }

  async function resetMemberPassword(user: {
    id: string;
    name: string;
    email: string;
  }) {
    const ok = await confirm({
      title: "Réinitialiser le mot de passe ?",
      description: `Réinitialiser le mot de passe de ${user.name} (${user.email}) et l'envoyer par e-mail + WhatsApp ?`,
      confirmLabel: "Réinitialiser",
    });
    if (!ok) {
      return;
    }
    setResetBusyId(user.id);
    const { res, data } = await fetchJson<{
      error?: string;
      temporaryPassword?: string;
    }>(`/api/admin/users/${user.id}/reset-password`, { method: "POST" });
    setResetBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Reset impossible");
      return;
    }
    toast.success("Mot de passe réinitialisé · envoi en cours");
    if (data?.temporaryPassword) {
      toast.message(`MDP temporaire : ${data.temporaryPassword}`, {
        duration: 15000,
      });
    }
  }

  async function inviteMember() {
    const role = isOrgOwner ? (inviteRole as "member" | "admin") : "member";
    const { error } = await authClient.organization.inviteMember({
      email: inviteEmail,
      role,
      organizationId: activeOrgId,
    });
    if (error) {
      toast.error(error.message ?? "Invitation échouée");
      return;
    }
    toast.success(`Invitation envoyée à ${inviteEmail}`);
    setInviteEmail("");
  }

  return (
    <div className="px-4 pb-6 pt-0 md:px-8">
      <div className="mb-6 space-y-3">
        <div>
          <h1 className="font-heading text-xl font-bold">
            {isOwner ? "Toutes les boutiques" : "Mes boutiques"}
          </h1>
          <p className="text-sm text-muted-foreground">
            1 organisation → plusieurs shops
          </p>
        </div>
        <div className="h-scroll h-scroll-fade w-full gap-2">
          <Link
            href="/shops/products"
            className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary-foreground"
          >
            Produits
          </Link>
          <Link
            href="/shops/orders"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Commandes
          </Link>
          <Link
            href="/shops/shipdeals"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            ShipDeal
          </Link>
          <Link
            href="/shops/reports"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Rapports
          </Link>
          <Link
            href="/shops/contacts"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Contacts
          </Link>
          <Link
            href="/shops/delivery"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Livraison
          </Link>
          {isOwner ? (
            <>
              <Link
                href="/shops/messaging"
                className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
              >
                Messages
              </Link>
              <Link
                href="/shops/admin/products"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Produits
              </Link>
              <Link
                href="/shops/admin/vendors"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Vendeurs & clients
              </Link>
              <Link
                href="/shops/admin/delivery"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Zones & livreurs
              </Link>
              <Link
                href="/shops/admin/ledger"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Ledger
              </Link>
              <Link
                href="/shops/kyc"
                className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
              >
                KYC
              </Link>
              <Link
                href="/shops/admin/attention"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                KPI
              </Link>
              <Link
                href="/shops/admin/boost"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                ShipBoost
              </Link>
              <Link
                href="/shops/admin/cis"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                CIS
              </Link>
              <Link
                href="/shops/admin/analytics"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Analytics
              </Link>
              <Link
                href="/shops/admin/campaigns"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Packs pub
              </Link>
              <Link
                href="/shops/admin/expansion"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Expansion
              </Link>
              <Link
                href="/shops/admin/content"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Contenu
              </Link>
              <Link
                href="/shops/admin/moderation"
                className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
              >
                NSFW
              </Link>
              <Link
                href="/shops/admin/security"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Security
              </Link>
            </>
          ) : null}
          <Link
            href="/onboarding"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            + Boutique
          </Link>
        </div>
      </div>

      {orgs.length > 0 && (
        <div className="mb-6">
          <Label className="mb-2 block">Organisation active</Label>
          <Select
            value={activeOrgId}
            onValueChange={async (v) => {
              if (!v) return;
              setActiveOrgId(v);
              await authClient.organization.setActive({ organizationId: v });
            }}
          >
            <SelectTrigger className="bg-surface-2">
              <SelectValue placeholder="Choisir" />
            </SelectTrigger>
            <SelectContent>
              {orgs.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-heading text-sm font-semibold">Boutiques</h2>
        <Dialog>
          <DialogTrigger className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[0.8rem] font-medium text-primary-foreground">
            <Plus className="size-4" /> Shop
          </DialogTrigger>
          <DialogContent className="bg-surface">
            <DialogHeader>
              <DialogTitle>Nouvelle boutique</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Logo (optionnel)</Label>
                <div className="flex items-center gap-3">
                  {shopLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shopLogoUrl}
                      alt=""
                      className="size-14 rounded-xl object-cover"
                    />
                  ) : null}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const uploaded = await uploadCompressedMedia(
                          file,
                          "avatar",
                        );
                        setShopLogoUrl(uploaded.url);
                      } catch (error) {
                        toast.error(
                          error instanceof Error
                            ? error.message
                            : "Logo impossible",
                        );
                      }
                    }}
                  />
                </div>
              </div>
              <Input
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="Nom de la boutique"
                className="bg-surface-2"
              />
              <div className="space-y-1">
                <Label>Monnaie</Label>
                <CurrencyPicker
                  value={shopCurrency}
                  onChange={setShopCurrency}
                />
              </div>
              <ShopFxRateField
                cdfPerUsd={shopFxCdf}
                onCdfPerUsd={setShopFxCdf}
                requireConfirm
                confirmed={shopFxConfirmed}
                onConfirmed={setShopFxConfirmed}
              />
              <div className="space-y-1">
                <Label>Localisation</Label>
                <KinshasaAddressForm
                  compact
                  autoLocate
                  value={shopAddress}
                  onChange={setShopAddress}
                />
              </div>
              <ShopSocialFields
                value={createSocials}
                onChange={setCreateSocials}
                idPrefix="create-shop"
              />
              <Button onClick={createShop} className="w-full">
                Créer
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {shops.length > 1 ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-surface px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            value={shopQuery}
            onChange={(e) => setShopQuery(e.target.value)}
            placeholder="Rechercher une boutique"
            className="h-10 border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {visibleShops.map((shop) => (
          <div
            key={shop.id}
            className="rounded-2xl border border-border bg-surface p-4"
          >
            <div className="flex items-start gap-3">
              <ShopBrand
                name={shop.name}
                slug={shop.slug}
                logoUrl={shop.logoUrl}
                showAt={false}
                avatarClassName="size-10 rounded-xl ring-1 ring-border"
                nameClassName="sr-only"
              />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  <Link
                    href={`/shop/${shop.slug}#produits`}
                    className="hover:underline"
                  >
                    {shop.name}
                  </Link>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  /{shop.slug} · {parseCurrency(shop.currency)} ·{" "}
                  {shop._count?.products ?? 0} produits
                  {shop.owner?.name ? ` · ${shop.owner.name}` : ""}
                  {shop.isActive === false ? " · off" : ""}
                </p>
                <p className="mt-1 text-[11px] text-trust">
                  1 $US ={" "}
                  {(
                    fxDrafts[shop.id] ??
                    shop.fxCdfPerUsd ??
                    DEFAULT_FX.cdfPerUsd
                  ).toLocaleString("fr-CD")}{" "}
                  CDF
                </p>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <Label className="text-[11px]">
                Taux du jour (config vendeur)
              </Label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={1}
                  className="h-9 bg-surface-2"
                  value={
                    fxDrafts[shop.id] ??
                    shop.fxCdfPerUsd ??
                    DEFAULT_FX.cdfPerUsd
                  }
                  onChange={(e) =>
                    setFxDrafts((prev) => ({
                      ...prev,
                      [shop.id]: Number.parseInt(e.target.value, 10) || 0,
                    }))
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-9 shrink-0"
                  disabled={fxSavingId === shop.id}
                  onClick={() => void saveShopFx(shop)}
                >
                  {fxSavingId === shop.id ? "…" : "Sauver"}
                </Button>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <ShopSocialFields
                idPrefix={`shop-${shop.id}`}
                value={socialDrafts[shop.id] ?? socialDraftFromUrls(shop)}
                onChange={(next) =>
                  setSocialDrafts((prev) => ({ ...prev, [shop.id]: next }))
                }
              />
              <Button
                type="button"
                size="sm"
                className="h-8 w-full"
                disabled={socialSavingId === shop.id}
                onClick={() => void saveShopSocials(shop)}
              >
                {socialSavingId === shop.id ? "…" : "Enregistrer les réseaux"}
              </Button>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                className="col-span-3 inline-flex h-7 items-center justify-center rounded-lg border border-border text-[0.8rem] font-medium"
                disabled={proBusyId === shop.id}
                onClick={() => void buyPro(shop)}
              >
                {proBusyId === shop.id
                  ? "…"
                  : shop.proUntil && new Date(shop.proUntil) > new Date()
                    ? `ShipPro actif jusqu'au ${new Date(shop.proUntil).toLocaleDateString("fr-FR")} · prolonger`
                    : "ShipPro 10 $/mois"}
              </button>
              <Link
                href={`/shop/${shop.slug}`}
                className="inline-flex h-7 items-center justify-center rounded-lg border border-border text-[0.8rem] font-medium"
              >
                Entrer
              </Link>
              <Link
                href={`/shops/products?shopId=${shop.id}`}
                className="inline-flex h-7 items-center justify-center rounded-lg border border-border text-[0.8rem] font-medium"
              >
                Produits
              </Link>
              <Link
                href={`/publish?shopId=${shop.id}`}
                className="inline-flex h-7 items-center justify-center rounded-lg bg-secondary text-[0.8rem] font-medium"
              >
                Publier
              </Link>
            </div>
          </div>
        ))}
        {visibleShops.length === 0 && (
          <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
            {shops.length === 0
              ? "Aucune boutique — créez-en une pour publier."
              : "Aucune boutique ne correspond."}
          </p>
        )}
      </div>

      <div className="mt-10">
        <div className="mb-3 flex items-center gap-2">
          <Users className="size-4 text-primary" />
          <h2 className="font-heading text-sm font-semibold">Utilisateurs</h2>
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          {isOwner
            ? "Owner : nom, rôle et accès live boutique. Sinon badge Influenceur requis pour le live."
            : "Vous voyez uniquement votre compte et les personnes que vous avez invitées. Acheteurs / abonnés → Contacts."}
        </p>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {(
            [
              ["all", "Tous", members.length],
              [
                "vendor",
                "Vendeurs",
                members.filter((m) => m.kind === "vendor").length,
              ],
              [
                "buyer",
                "Acheteurs",
                members.filter((m) => m.kind === "buyer").length,
              ],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMemberFilter(key)}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-[11px] font-semibold",
                memberFilter === key
                  ? "bg-primary text-white"
                  : "bg-muted/40 text-muted-foreground",
              )}
            >
              {label} ({count})
            </button>
          ))}
        </div>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
          <Input
            type="email"
            placeholder="email@exemple.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            className="bg-surface-2"
          />
          {isOrgOwner ? (
            <Select
              value={inviteRole}
              onValueChange={(v) => v && setInviteRole(v)}
            >
              <SelectTrigger className="w-full bg-surface-2 sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">Member</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <span className="inline-flex h-9 items-center rounded-lg border border-border bg-surface-2 px-3 text-xs text-muted-foreground">
              Rôle : member
            </span>
          )}
          <Button onClick={inviteMember}>Inviter</Button>
        </div>
        {!isOrgOwner ? (
          <p className="mb-4 text-[11px] text-muted-foreground">
            Seul l&apos;owner peut inviter un admin ou changer un rôle.
          </p>
        ) : null}
        <ul className="space-y-2">
          {members
            .filter((m) =>
              memberFilter === "all" ? true : m.kind === memberFilter,
            )
            .map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              >
                <span className="min-w-0 flex-1">
                  {editingMemberId === m.id ? (
                    <span className="flex w-full flex-col gap-2 py-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <Input
                          value={editingMemberName}
                          onChange={(e) => setEditingMemberName(e.target.value)}
                          className="h-8 max-w-[14rem] bg-surface-2 text-sm"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === "Enter")
                              void saveMemberProfile(m.id, m.role);
                            if (e.key === "Escape") setEditingMemberId(null);
                          }}
                        />
                        <Select
                          value={editingMemberRole}
                          onValueChange={(v) => {
                            if (v === "member" || v === "admin") {
                              setEditingMemberRole(v);
                            }
                          }}
                        >
                          <SelectTrigger className="h-8 w-28 bg-surface-2 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="member">Member</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          className="h-8 text-xs"
                          disabled={nameSavingId === m.id}
                          onClick={() => void saveMemberProfile(m.id, m.role)}
                        >
                          OK
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 text-xs"
                          onClick={() => setEditingMemberId(null)}
                        >
                          Annuler
                        </Button>
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {m.user?.email}
                        {m.user?.phone ? ` · ${m.user.phone}` : ""}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold">{m.user?.name}</span>{" "}
                      {m.isMe && (
                        <span className="text-[10px] font-bold text-primary">
                          (vous)
                        </span>
                      )}{" "}
                      <span className="text-muted-foreground">
                        ({m.user?.email})
                      </span>
                    </>
                  )}
                  <span
                    className={cn(
                      "ml-2 rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                      m.kind === "vendor"
                        ? "bg-primary/15 text-primary"
                        : "bg-muted/50 text-muted-foreground",
                    )}
                  >
                    {m.kind === "vendor"
                      ? `Vendeur · ${m.shopCount} boutique${m.shopCount > 1 ? "s" : ""}`
                      : "Acheteur"}
                  </span>
                  {m.liveAccessGranted ? (
                    <span className="ml-1 rounded-md bg-[#ff2d45]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#ff2d45]">
                      Live
                    </span>
                  ) : null}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {isOrgOwner && m.role !== "owner" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs"
                      disabled={nameSavingId === m.id}
                      onClick={() => {
                        setEditingMemberId(m.id);
                        setEditingMemberName(m.user?.name ?? "");
                        setEditingMemberRole(
                          m.role === "admin" ? "admin" : "member",
                        );
                      }}
                    >
                      <Pencil className="size-3" />
                      Nom / rôle
                    </Button>
                  ) : null}
                  {isOrgOwner && m.role !== "owner" && m.kind === "vendor" ? (
                    <Button
                      size="sm"
                      variant={m.liveAccessGranted ? "default" : "outline"}
                      className={cn(
                        "h-8 gap-1 text-xs",
                        m.liveAccessGranted &&
                          "bg-[#ff2d45] hover:bg-[#ff4056]",
                      )}
                      disabled={liveSavingId === m.id}
                      onClick={() =>
                        void toggleMemberLiveAccess(m.id, !m.liveAccessGranted)
                      }
                    >
                      <Radio className="size-3" />
                      {m.liveAccessGranted ? "Live on" : "Accès live"}
                    </Button>
                  ) : null}
                  {isOwner ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 text-xs"
                      disabled={resetBusyId === m.user.id}
                      onClick={() => resetMemberPassword(m.user)}
                    >
                      <KeyRound className="size-3" />
                      Reset MDP
                    </Button>
                  ) : null}
                  {isOrgOwner && m.role !== "owner" ? (
                    <Select
                      value={m.role}
                      onValueChange={(v) => {
                        if (v && v !== m.role) changeMemberRole(m.id, v);
                      }}
                      disabled={roleSavingId === m.id}
                    >
                      <SelectTrigger className="h-8 w-32 bg-surface-2 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="member">Member</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="rounded-md bg-muted/40 px-2 py-0.5 text-xs capitalize">
                      {m.role}
                    </span>
                  )}
                </div>
              </li>
            ))}
          {members.filter((m) =>
            memberFilter === "all" ? true : m.kind === memberFilter,
          ).length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {memberFilter === "vendor"
                ? "Aucun vendeur"
                : memberFilter === "buyer"
                  ? "Aucun acheteur"
                  : "Aucun utilisateur"}
            </p>
          )}
        </ul>
      </div>
      <ConfirmDialog />
    </div>
  );
}
