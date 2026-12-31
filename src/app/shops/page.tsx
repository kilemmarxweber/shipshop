"use client";

import { usePageBack } from "@/components/back-nav-context";
import { ShopCard, type SellerShop as Shop } from "@/components/seller/shop-card";
import { TeamInvitationsList } from "@/components/seller/team-invitations";
import { TeamShops } from "@/components/seller/team-shops";
import { Button } from "@/components/ui/button";
import { DrawerRow } from "@/components/ui/drawer-row";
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
import { canResetPassword } from "@/lib/org-access";
import { fetchJson } from "@/lib/fetch-json";
import {
  clearPaymentIdempotencyKey,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { cn } from "@/lib/utils";
import { KeyRound, Pencil, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PageLoader } from "@/components/page-loader";
import { myShopKinds, rememberMyShops } from "@/lib/business/shop-kind-memory";
import { loadingMyShop, myShopsTitle } from "@/lib/business/shop-words";

type Org = { id: string; name: string; slug: string };

type OrgMember = {
  id: string;
  role: string;
  userId: string;
  shopCount: number;
  kind: "vendor" | "buyer";
  isMe?: boolean;
  /** Une boutique active suffit : le live est ouvert à tous les vendeurs. */
  canGoLive?: boolean;
  user: { id: string; name: string; email: string; phone?: string | null };
};

/** L'équipe Kwetu Shop voit tous les Business : reçus par paquets. */
const SHOPS_PAGE = 30;

type MineShops = {
  shops?: Shop[];
  isPlatformOwner?: boolean;
  /** `total` et `nextCursor` : réponse par pages, plateforme seulement. */
  total?: number;
  nextCursor?: string | null;
};

async function fetchShopPage(q: string, cursor = "") {
  const res = await fetch(
    `/api/shops?mine=1&take=${SHOPS_PAGE}` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "") +
      (q ? `&q=${encodeURIComponent(q)}` : ""),
  );
  return { res, data: (res.ok ? await res.json() : {}) as MineShops };
}

/** Relit autant de pages qu'affichées : la carte ouverte reste en place. */
async function fetchShopPages(q: string, pages: number) {
  const first = await fetchShopPage(q);
  const shops = [...(first.data.shops ?? [])];
  let nextCursor = first.data.nextCursor;
  for (let page = 1; page < pages && nextCursor; page++) {
    const next = await fetchShopPage(q, nextCursor);
    if (!next.res.ok) break;
    shops.push(...(next.data.shops ?? []));
    nextCursor = next.data.nextCursor;
  }
  return { res: first.res, data: { ...first.data, shops, nextCursor } };
}

export default function ShopsPage() {
  const { data: session } = authClient.useSession();
  usePageBack({ fallbackHref: "/profile" });
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>("");
  const [shops, setShops] = useState<Shop[]>([]);
  /** Boutique ouverte ; `undefined` : rien touché encore. */
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);
  const [usersOpen, setUsersOpen] = useState(false);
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
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingMemberName, setEditingMemberName] = useState("");
  const [editingMemberRole, setEditingMemberRole] = useState<
    "member" | "admin"
  >("member");
  const [resetBusyId, setResetBusyId] = useState<string | null>(null);
  const [proBusyId, setProBusyId] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const [shopQuery, setShopQuery] = useState("");
  /** Relit « Boutiques de ton équipe » après une invitation acceptée. */
  const [teamVersion, setTeamVersion] = useState(0);
  const activatedOrg = useRef<string | null>(null);
  /** Sans cela, « Aucune boutique » s'affichait avant la réponse. */
  const [loaded, setLoaded] = useState(false);
  /** Liste reçue par pages (plateforme) ; `null` : liste entière. */
  const [paging, setPaging] = useState<{ total: number; next: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Recherche dont les résultats sont affichés. */
  const [shownQuery, setShownQuery] = useState("");
  const [searchFailed, setSearchFailed] = useState(false);
  const askedQuery = useRef("");
  const pagesShown = useRef(1);

  const myRole = members.find((m) => m.isMe)?.role;
  // Une seule boutique : pas de liste à parcourir, elle est déjà ouverte.
  const opened = openId === undefined && shops.length === 1 && !shopQuery ? shops[0]!.id : openId;
  const byPages = paging !== null;
  const total = paging?.total ?? shops.length;
  const searching = byPages && !searchFailed && shopQuery.trim() !== shownQuery;
  const visibleShops = useMemo(() => {
    const needle = shopQuery.trim().toLowerCase();
    if (!needle) return shops;
    return shops.filter((shop) =>
      `${shop.name} ${shop.slug} ${shop.owner?.name ?? ""} ${shop.owner?.email ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [shops, shopQuery]);

  async function readSeller() {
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

    const query = askedQuery.current;
    const { data: mineJson } = await fetchShopPages(query, pagesShown.current);
    // Une recherche ne rend que les Business trouvés : pas « les miens ».
    if (!query) rememberMyShops(session?.user?.id, mineJson);
    setPaging(
      mineJson.total != null ? { total: mineJson.total, next: mineJson.nextCursor ?? null } : null,
    );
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
    setLoaded(true);

    const membersRes = await fetch("/api/org/members");
    if (membersRes.ok) {
      const membersJson = await membersRes.json();
      const list = (membersJson.members as OrgMember[]) ?? [];
      setMembers(list);
      setIsOrgOwner(Boolean(membersJson.isOwner));
      if (membersJson.isOwner) setIsOwner(true);
    }
  }

  /** Même en échec, la phrase de chargement doit laisser la place. */
  async function loadSeller() {
    try {
      await readSeller();
    } finally {
      setLoaded(true);
    }
  }

  async function searchShops(query: string) {
    if (query === askedQuery.current) return;
    askedQuery.current = query;
    pagesShown.current = 1;
    setSearchFailed(false);
    const failed = () => {
      // La liste affichée reste celle d'avant : la prochaine frappe réessaie.
      askedQuery.current = shownQuery;
      setSearchFailed(true);
      toast.error("Recherche impossible. Vérifiez votre réseau.");
    };
    const answer = await fetchShopPages(query, 1).catch(() => null);
    if (askedQuery.current !== query) return;
    if (!answer?.res.ok) return failed();
    const { data } = answer;
    setShops(data.shops ?? []);
    setPaging({ total: data.total ?? 0, next: data.nextCursor ?? null });
    setShownQuery(query);
  }

  useEffect(() => {
    if (!byPages) return;
    const timer = setTimeout(() => void searchShops(shopQuery.trim()), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopQuery, byPages]);

  async function loadMoreShops() {
    if (!paging?.next || loadingMore) return;
    setLoadingMore(true);
    const query = askedQuery.current;
    const answer = await fetchShopPage(query, paging.next).catch(() => null);
    setLoadingMore(false);
    if (!answer?.res.ok || query !== askedQuery.current) return;
    const { data } = answer;
    pagesShown.current += 1;
    setShops((current) => [...current, ...(data.shops ?? [])]);
    setPaging({ total: data.total ?? paging.total, next: data.nextCursor ?? null });
  }

  useEffect(() => {
    if (session?.user?.id) loadSeller();
    // Relu quand le compte change seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /** ShipPro : confirmation, un seul envoi à la fois, même clé si on réessaie. */
  async function buyPro(shop: Shop) {
    const active = Boolean(shop.proUntil && new Date(shop.proUntil) > new Date());
    const ok = await confirm({
      title: active ? "Prolonger ShopPro de 30 jours ?" : "Activer ShopPro ?",
      description: `10 $US (convertis dans la devise de ${shop.name}) seront débités du portefeuille du propriétaire du Business.${active ? " Les 30 jours s'ajoutent à la date de fin actuelle." : ""}`,
      confirmLabel: active ? "Prolonger" : "Activer",
    });
    if (!ok) return;
    const intent = `shippro:${shop.id}`;
    setProBusyId(shop.id);
    // Prix exact dans la devise de la boutique : c'est le plafond confirmé au PIN.
    const price = await fetchJson<{ currency?: string; priceCents?: number; error?: string }>(
      `/api/shops/${shop.slug}/pro`,
    );
    if (!price.res.ok || !price.data?.currency) {
      setProBusyId(null);
      toast.error(price.data?.error ?? "ShopPro impossible");
      return;
    }
    const { res, data } = await fetchJson<{
      error?: string;
      proUntil?: string;
    }>(`/api/shops/${shop.slug}/pro`, {
      method: "POST",
      headers: { "Idempotency-Key": paymentIdempotencyKey(intent) },
      pin: {
        title: "Payer ShopPro",
        amounts: [{ currency: price.data.currency, cents: price.data.priceCents ?? 0 }],
      },
    });
    setProBusyId(null);
    // Réponse reçue : nouvelle clé au prochain achat. Réseau coupé : on garde
    // la clé, le prochain essai ne débite pas deux fois.
    if (data) clearPaymentIdempotencyKey(intent);
    if (!res.ok) {
      toast.error(data?.error ?? "ShopPro impossible");
      return;
    }
    toast.success(
      data?.proUntil
        ? `ShopPro actif jusqu'au ${new Date(data.proUntil).toLocaleDateString("fr-FR")}`
        : "ShopPro activé 30 jours",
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
    <div className="px-4 pb-6 pt-1.5 md:px-8">
      <div className="mb-6 space-y-3">
        <div>
          <h1 className="font-heading text-xl font-bold">
            {isOwner ? "Tous les Business" : myShopsTitle(myShopKinds(session.user.id))}
          </h1>
          {total > 1 ? (
            <p className="text-sm text-muted-foreground">
              Touche un Business pour le gérer.
            </p>
          ) : null}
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
            href="/shops/shipments"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Expéditions
          </Link>
          <Link
            href="/shops/shipdeals"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            ShopDeal
          </Link>
          <Link
            href="/shops/reports"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Rapports
          </Link>
          <Link
            href="/seller/boost"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            ShopBoost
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
          <Link
            href="/shops/users"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium whitespace-nowrap"
          >
            Utilisateurs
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
                href="/shops/admin/users"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Tous les utilisateurs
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
                href="/shops/admin/transactions"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Suivi des transactions
              </Link>
              <Link
                href="/shops/admin/ledger"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Ledger
              </Link>
              <Link
                href="/shops/admin/issues"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Soucis après remise
              </Link>
              <Link
                href="/shops/admin/supervision"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Supervision livraison
              </Link>
              <Link
                href="/shops/admin/losses"
                className="inline-flex h-7 items-center rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[0.8rem] font-medium whitespace-nowrap text-primary"
              >
                Colis perdus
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
                ShopBoost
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

      <div className="mb-4">
        <TeamInvitationsList onAnswered={() => setTeamVersion((value) => value + 1)} />
      </div>
      <TeamShops version={teamVersion} />

      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-heading text-sm font-semibold">
          Business{total > 1 ? ` (${total})` : ""}
        </h2>
        <Link
          href="/onboarding"
          className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3 text-[0.8rem] font-medium text-primary-foreground"
        >
          <Plus className="size-4" /> Nouveau Business
        </Link>
      </div>

      {total > 1 || shopQuery ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-surface px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            value={shopQuery}
            onChange={(e) => setShopQuery(e.target.value)}
            placeholder="Rechercher un Business"
            className="h-10 border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
        </div>
      ) : null}

      <div className="grid items-start gap-2 sm:grid-cols-2 sm:gap-3">
        {visibleShops.map((shop) => (
          <ShopCard
            key={shop.id}
            shop={shop}
            open={opened === shop.id}
            showOwner={isOwner}
            proBusy={proBusyId === shop.id}
            onToggle={() => setOpenId(opened === shop.id ? null : shop.id)}
            onSaved={loadSeller}
            onPro={() => void buyPro(shop)}
          />
        ))}
        {!loaded && visibleShops.length === 0 ? (
          <PageLoader className="col-span-full min-h-0 py-8" label={loadingMyShop(myShopKinds(session.user.id))} />
        ) : null}
        {loaded && !searching && visibleShops.length === 0 && (
          <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
            {shops.length === 0 && !shopQuery.trim()
              ? "Aucun Business — créez-en un pour publier."
              : "Aucun Business ne correspond."}
          </p>
        )}
        {searching && visibleShops.length === 0 ? (
          <p className="col-span-full py-8 text-center text-sm text-muted-foreground">Recherche…</p>
        ) : null}
      </div>

      {paging?.next && !searching ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 h-11 w-full"
          disabled={loadingMore}
          onClick={() => void loadMoreShops()}
        >
          {loadingMore
            ? "Chargement…"
            : shopQuery.trim()
              ? "Voir plus"
              : `Voir plus (${Math.max(0, total - shops.length)})`}
        </Button>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
        <DrawerRow
          first
          icon={Users}
          title="Utilisateurs"
          hint={`${members.length} compte${members.length > 1 ? "s" : ""}`}
          open={usersOpen}
          onToggle={() => setUsersOpen((value) => !value)}
        >
        <p className="text-[11px] text-muted-foreground">
          {isOwner
            ? "Owner : nom, rôle et accès. Le live est ouvert à tous les vendeurs."
            : "Vous voyez uniquement votre compte et les personnes que vous avez invitées. Acheteurs / abonnés → Contacts."}
        </p>
        <div className="flex flex-wrap gap-1.5">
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
        <div className="flex flex-col gap-2 sm:flex-row">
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
          <p className="text-[11px] text-muted-foreground">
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
                  {m.canGoLive ? (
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
                  {canResetPassword(myRole, m.role) ? (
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
        </DrawerRow>
      </div>
      <ConfirmDialog />
    </div>
  );
}
