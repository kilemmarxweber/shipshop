"use client";

import { useDraftLevel } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PhoneField } from "@/components/phone-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { usePromptDialog } from "@/components/use-prompt-dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { canResetPassword } from "@/lib/org-access";
import { cn, formatMoney } from "@/lib/utils";
import {
  Building2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  Search,
  ShieldCheck,
  Square,
  Store,
  Trash2,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

type RoleFilter = "all" | "client" | "seller" | "courier" | "partner" | "team";
type StatusFilter = "all" | "active" | "disabled" | "deletion";
type UserRole = Exclude<RoleFilter, "all">;

type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailIsTechnical: boolean;
  phone: string | null;
  image: string | null;
  createdAt: string;
  disabledAt: string | null;
  disabledReason: string | null;
  ageRange?: string | null;
  memberId: string | null;
  role: string;
  roles: UserRole[];
  ordersCount: number;
  walletBalanceCents: number;
  deletionRequestedAt: string | null;
  liveAccessGranted: boolean;
  kyc: { status: string } | null;
  shops: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
    productsCount: number;
    ordersCount: number;
  }[];
  courier: {
    id: string;
    suspended: boolean;
    suspendedReason: string | null;
    available: boolean;
    deliveriesCount: number;
    shop: { id: string; name: string } | null;
    company: { id: string; legalName: string } | null;
  } | null;
  partners: { id: string; name: string; role: string; status: string }[];
};

type ListResponse = {
  users?: AdminUser[];
  total?: number;
  hasMore?: boolean;
  counts?: { roles: Record<RoleFilter, number>; statuses: Record<StatusFilter, number> };
  viewer?: { id: string; role: string | null };
  error?: string;
};

type EditDraft = {
  id: string;
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
};

const ROLE_TABS: [RoleFilter, string][] = [
  ["all", "Tous"],
  ["client", "Clients"],
  ["seller", "Vendeurs"],
  ["courier", "Livreurs"],
  ["partner", "Partenaires"],
  ["team", "Équipe"],
];

const STATUS_TABS: [StatusFilter, string][] = [
  ["all", "Tous"],
  ["active", "Actifs"],
  ["disabled", "Désactivés"],
  ["deletion", "Suppression demandée"],
];

const ROLE_BADGE: Record<UserRole, { label: string; className: string }> = {
  client: { label: "Client", className: "bg-surface-2 text-foreground" },
  seller: { label: "Vendeur", className: "bg-primary/15 text-primary" },
  courier: { label: "Livreur", className: "bg-sky-500/15 text-sky-600 dark:text-sky-300" },
  partner: { label: "Partenaire", className: "bg-violet-500/15 text-violet-600 dark:text-violet-300" },
  team: { label: "Équipe", className: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" },
};

const PARTNER_STATUS: Record<string, string> = {
  active: "Actif",
  suspended: "Suspendu",
  ended: "Partenariat terminé",
};

const LINK_BUTTON = buttonVariants({ size: "sm", variant: "outline" });

const isTeam = (user: AdminUser) => user.role === "owner" || user.role === "admin";
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
const dateFr = (iso: string) => new Date(iso).toLocaleDateString("fr-FR");

function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", className)}>
      {children}
    </span>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Store;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
      </p>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/** Owner plateforme : tous les comptes et toutes les actions au même endroit. */
export default function AdminUsersPage() {
  const { data: session } = authClient.useSession();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [role, setRole] = useState<RoleFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [counts, setCounts] = useState<ListResponse["counts"]>();
  const [viewer, setViewer] = useState<ListResponse["viewer"]>();
  // Chargement = filtres pas encore servis, ou page suivante demandée.
  const filterKey = [role, status, q].join("\u0000");
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loading = loadedKey !== filterKey || loadingMore;
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const closeEditing = useDraftLevel(editing, () => setEditing(null), busy);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const { prompt, PromptDialog } = usePromptDialog();
  const requestId = useRef(0);
  const isOrgOwner = viewer?.role === "owner";

  useEffect(() => {
    const timer = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [qInput]);

  const fetchPage = useCallback(
    (nextPage: number) => {
      const params = new URLSearchParams({ role, status, q, page: String(nextPage) });
      return fetchJson<ListResponse>(`/api/admin/users?${params}`);
    },
    [role, status, q],
  );

  /** Range une page reçue (la première remplace, les suivantes s'ajoutent). */
  const apply = useCallback(
    (nextPage: number, key: string, { res, data }: { res: Response; data: ListResponse | null }) => {
      setLoadingMore(false);
      setLoadedKey(key);
      if (res.status === 403) {
        setAllowed(false);
        return;
      }
      setAllowed(true);
      if (!res.ok || !data?.users) {
        toast.error(data?.error ?? "Impossible de charger les utilisateurs");
        return;
      }
      const rows = data.users;
      setUsers((prev) => {
        if (nextPage === 1) return rows;
        const known = new Set(prev.map((user) => user.id));
        return [...prev, ...rows.filter((user) => !known.has(user.id))];
      });
      setTotal(data.total ?? 0);
      setHasMore(Boolean(data.hasMore));
      setCounts(data.counts);
      setViewer(data.viewer);
      setPage(nextPage);
    },
    [],
  );

  // Première page à chaque changement de filtre ; une réponse en retard est ignorée.
  useEffect(() => {
    if (!session) return;
    const id = ++requestId.current;
    void fetchPage(1).then((result) => {
      if (id === requestId.current) apply(1, filterKey, result);
    });
  }, [session, fetchPage, apply, filterKey]);

  async function loadMore() {
    const id = ++requestId.current;
    setLoadingMore(true);
    const result = await fetchPage(page + 1);
    if (id === requestId.current) apply(page + 1, filterKey, result);
  }

  /** Recharge les pages déjà ouvertes après une action. */
  async function reload() {
    const params = new URLSearchParams({
      role,
      status,
      q,
      page: "1",
      pageSize: String(Math.min(Math.max(users.length, 20), 50)),
    });
    const { res, data } = await fetchJson<ListResponse>(`/api/admin/users?${params}`);
    if (!res.ok || !data?.users) return;
    setUsers(data.users);
    setTotal(data.total ?? 0);
    setHasMore(Boolean(data.hasMore));
    setCounts(data.counts);
    // Page suivante : les doublons sont écartés à l'ajout.
    setPage(Math.max(1, Math.floor(data.users.length / 20)));
  }

  async function send(
    url: string,
    init: RequestInit,
    done: string,
  ): Promise<{ ok: boolean; data: Record<string, unknown> | null }> {
    setBusy(true);
    const { res, data } = await fetchJson<Record<string, unknown>>(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(typeof data?.error === "string" ? data.error : "Action impossible");
      return { ok: false, data };
    }
    toast.success(done);
    await reload();
    return { ok: true, data };
  }

  function chooseRole(next: RoleFilter) {
    setRole(next);
    setStatus("all");
    setOpenId(null);
    setSelected(new Set());
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function disableText(user: AdminUser) {
    const parts = [`${user.name} sera déconnecté et ne pourra plus se connecter.`];
    if (user.courier) parts.push("Il ne recevra plus de courses.");
    if (user.shops.length > 0) {
      parts.push("Ses boutiques restent en ligne : désactive-les à part si besoin.");
    }
    parts.push("Tu pourras le réactiver.");
    return parts.join(" ");
  }

  async function disable(user: AdminUser) {
    const ok = await confirm({
      title: "Désactiver ce compte ?",
      description: disableText(user),
      confirmLabel: "Désactiver",
    });
    if (!ok) return;
    const typed = await prompt({
      title: "Motif",
      description: "Optionnel, gardé avec le compte. « Annuler » ne change rien.",
      placeholder: "Motif (optionnel)",
    });
    if (typed === null) return;
    const reason = typed.trim() || undefined;
    await send(
      `/api/admin/users/${user.id}`,
      { method: "PATCH", body: JSON.stringify({ action: "archive", reason }) },
      "Compte désactivé",
    );
  }

  async function enable(user: AdminUser) {
    const extra = [
      user.courier?.suspended && user.courier.suspendedReason?.startsWith("Compte désactivé")
        ? "Il pourra de nouveau recevoir des courses."
        : "",
      user.shops.length > 0 ? "Ses boutiques seront réactivées aussi." : "",
    ]
      .filter(Boolean)
      .join(" ");
    const ok = await confirm({
      title: "Réactiver ce compte ?",
      description: `${user.name} pourra de nouveau se connecter. ${extra}`.trim(),
      confirmLabel: "Réactiver",
    });
    if (!ok) return;
    await send(
      `/api/admin/users/${user.id}`,
      { method: "PATCH", body: JSON.stringify({ action: "unarchive" }) },
      "Compte réactivé",
    );
  }

  async function resetPassword(user: AdminUser) {
    const ok = await confirm({
      title: "Réinitialiser le mot de passe ?",
      description: `${user.name} sera déconnecté et recevra un mot de passe provisoire par e-mail${user.phone ? " et WhatsApp (SMS si besoin)" : ""}.`,
      confirmLabel: "Réinitialiser",
    });
    if (!ok) return;
    const { ok: done, data } = await send(
      `/api/admin/users/${user.id}/reset-password`,
      { method: "POST" },
      "Mot de passe réinitialisé · envoi en cours",
    );
    if (done && typeof data?.temporaryPassword === "string") {
      toast.message(`Mot de passe provisoire : ${data.temporaryPassword}`, {
        duration: 20000,
        description: "Donne-le lui si le message n'arrive pas. Il devra le changer.",
      });
    }
  }

  async function remove(user: AdminUser) {
    const kept =
      user.ordersCount > 0 || user.shops.length > 0
        ? " Ses commandes et écritures restent, sans nom ni coordonnées. Ses boutiques seront fermées."
        : "";
    const ok = await confirm({
      title: "Supprimer définitivement ?",
      description: `Le compte de ${user.name} sera supprimé. Impossible d'annuler.${kept}`,
      confirmLabel: "Supprimer",
    });
    if (!ok) return;
    const result = await send(`/api/admin/users/${user.id}`, { method: "DELETE" }, "Compte supprimé");
    if (result.ok) setOpenId(null);
  }

  async function setShopActive(shopId: string, active: boolean, name: string) {
    if (!active) {
      const ok = await confirm({
        title: "Désactiver la boutique ?",
        description: `« ${name} » et ses articles ne seront plus visibles, et le live sera coupé.`,
        confirmLabel: "Désactiver",
      });
      if (!ok) return;
    }
    await send(
      "/api/admin/vendors",
      { method: "PATCH", body: JSON.stringify({ shopId, action: active ? "activate" : "deactivate" }) },
      active ? "Boutique réactivée" : "Boutique désactivée",
    );
  }

  async function setAdmin(user: AdminUser, makeAdmin: boolean) {
    if (!user.memberId) return;
    const ok = await confirm({
      title: makeAdmin ? "Donner le rôle admin ?" : "Retirer le rôle admin ?",
      description: makeAdmin
        ? `${user.name} aura accès à toute l'administration de la plateforme.`
        : `${user.name} redevient un compte normal.`,
      confirmLabel: makeAdmin ? "Rendre admin" : "Retirer",
    });
    if (!ok) return;
    await send(
      "/api/org/members",
      { method: "PATCH", body: JSON.stringify({ memberId: user.memberId, role: makeAdmin ? "admin" : "member" }) },
      makeAdmin ? "Rôle admin donné" : "Rôle admin retiré",
    );
  }

  async function toggleGifts(user: AdminUser) {
    if (!user.memberId) return;
    await send(
      "/api/org/members",
      { method: "PATCH", body: JSON.stringify({ memberId: user.memberId, liveAccess: !user.liveAccessGranted }) },
      user.liveAccessGranted ? "Cadeaux retirés" : "Cadeaux autorisés",
    );
  }

  async function saveEdit() {
    if (!editing) return;
    const body: Record<string, unknown> = {
      action: "update",
      name: editing.name.trim(),
      email: editing.email.trim(),
      phone: editing.phone || null,
    };
    if (editing.dateOfBirth) body.dateOfBirth = editing.dateOfBirth;
    const { ok } = await send(
      `/api/admin/users/${editing.id}`,
      { method: "PATCH", body: JSON.stringify(body) },
      "Compte mis à jour",
    );
    if (ok) setEditing(null);
  }

  async function bulk(action: "archive" | "unarchive") {
    const ids = [...selected];
    if (ids.length === 0) return;
    const ok = await confirm({
      title: action === "archive" ? `Désactiver ${plural(ids.length, "compte")} ?` : `Réactiver ${plural(ids.length, "compte")} ?`,
      description:
        action === "archive"
          ? "Ils seront déconnectés et ne pourront plus se connecter. Les livreurs ne recevront plus de courses. L'équipe et ton propre compte sont ignorés."
          : "Ils pourront de nouveau se connecter. Les boutiques des vendeurs seront réactivées aussi.",
      confirmLabel: action === "archive" ? "Désactiver" : "Réactiver",
    });
    if (!ok) return;
    let reason: string | undefined;
    if (action === "archive") {
      const typed = await prompt({
        title: "Motif",
        description: "Optionnel, gardé avec chaque compte. « Annuler » ne change rien.",
        placeholder: "Motif (optionnel)",
      });
      if (typed === null) return;
      reason = typed.trim() || undefined;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ done?: number; skipped?: { reason: string }[]; error?: string }>(
      "/api/admin/users/bulk",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, userIds: ids, reason }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return;
    }
    const skipped = data?.skipped?.length ?? 0;
    toast.success(
      `${plural(data?.done ?? 0, "compte")} ${action === "archive" ? "désactivé" : "réactivé"}${(data?.done ?? 0) > 1 ? "s" : ""}${skipped ? ` · ${skipped} ignoré${skipped > 1 ? "s" : ""}` : ""}`,
    );
    setSelected(new Set());
    setSelecting(false);
    await reload();
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }

  if (allowed === null) return <PageLoader />;

  if (!allowed) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="font-heading text-lg font-bold">Accès refusé</p>
        <p className="mt-2 text-sm text-muted-foreground">Réservé à l&apos;owner ou un admin plateforme.</p>
        <Link href="/shops" className="mt-4 inline-block text-sm text-primary">
          Retour
        </Link>
      </div>
    );
  }

  const statusTabs = STATUS_TABS.filter(
    ([key]) => key === "all" || key === status || (counts?.statuses[key] ?? 0) > 0,
  );
  const allOnPageSelected = users.length > 0 && users.every((user) => selected.has(user.id));

  return (
    <div className={cn("px-4 pt-0 md:px-8", selecting ? "pb-40" : "pb-6")}>
      <div className="mb-4">
        <h1 className="font-heading text-xl font-bold">Utilisateurs</h1>
        <p className="text-xs text-muted-foreground">
          Tous les comptes : clients, vendeurs, livreurs, partenaires et équipe. Un compte peut avoir plusieurs rôles.
        </p>
      </div>

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={qInput}
          onChange={(event) => setQInput(event.target.value)}
          placeholder="Nom, e-mail, téléphone, boutique ou société"
          className="bg-surface-2 pl-9"
          aria-label="Rechercher un utilisateur"
        />
      </div>

      <div className="-mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0" role="tablist">
        {ROLE_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={role === key}
            onClick={() => chooseRole(key)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors",
              role === key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-surface text-foreground hover:bg-surface-2",
            )}
          >
            {label}
            <span className="ml-1 opacity-70">{counts?.roles[key] ?? "…"}</span>
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {statusTabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setStatus(key);
              setSelected(new Set());
            }}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-semibold",
              status === key ? "bg-foreground text-background" : "bg-surface-2 text-muted-foreground",
            )}
          >
            {label} · {counts?.statuses[key] ?? 0}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1.5">
          {selecting ? (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setSelected(allOnPageSelected ? new Set() : new Set(users.map((user) => user.id)))
                }
              >
                {allOnPageSelected ? "Tout désélectionner" : "Tout sélectionner"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSelecting(false);
                  setSelected(new Set());
                }}
              >
                <X className="size-4" />
                Annuler
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setSelecting(true)} disabled={users.length === 0}>
              <CheckSquare className="size-4" />
              Sélectionner
            </Button>
          )}
        </div>
      </div>

      <p className="mb-2 text-xs text-muted-foreground">
        {loading && users.length === 0 ? "Chargement…" : plural(total, "compte")}
      </p>

      {!loading && users.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          Aucun compte ne correspond.
        </div>
      ) : null}

      <ul className="space-y-2">
        {users.map((user) => {
          const open = openId === user.id;
          const self = user.id === viewer?.id;
          const team = isTeam(user);
          const contact = user.phone ?? (user.emailIsTechnical ? "" : user.email);
          return (
            <li
              key={user.id}
              className={cn(
                "overflow-hidden rounded-2xl border bg-surface",
                open ? "border-primary" : "border-border",
              )}
            >
              <div className="flex items-center gap-3 px-3 py-2.5">
                {selecting ? (
                  <button
                    type="button"
                    onClick={() => toggleSelected(user.id)}
                    aria-label={selected.has(user.id) ? `Retirer ${user.name}` : `Sélectionner ${user.name}`}
                    className="shrink-0 text-primary"
                  >
                    {selected.has(user.id) ? <CheckSquare className="size-5" /> : <Square className="size-5" />}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => (selecting ? toggleSelected(user.id) : setOpenId(open ? null : user.id))}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element -- avatars d'origines variées
                    <img src={user.image} alt="" className="size-10 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-sm font-bold">
                      {user.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold">{user.name}</span>
                      {self ? <Badge className="bg-surface-2">Toi</Badge> : null}
                    </span>
                    <span className="mt-0.5 flex flex-wrap gap-1">
                      {user.roles.map((r) => (
                        <Badge key={r} className={ROLE_BADGE[r].className}>
                          {r === "team" ? (user.role === "owner" ? "Owner" : "Admin") : ROLE_BADGE[r].label}
                        </Badge>
                      ))}
                      {user.disabledAt ? <Badge className="bg-red-500/15 text-red-600 dark:text-red-300">Désactivé</Badge> : null}
                      {user.deletionRequestedAt ? (
                        <Badge className="bg-red-500/15 text-red-600 dark:text-red-300">Suppression demandée</Badge>
                      ) : null}
                      {user.courier?.suspended && !user.disabledAt ? (
                        <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-300">Livreur suspendu</Badge>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {[contact, `inscrit le ${dateFr(user.createdAt)}`, user.ordersCount ? plural(user.ordersCount, "commande") : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {selecting ? null : open ? (
                    <ChevronUp className="size-5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronDown className="size-5 shrink-0 text-muted-foreground" />
                  )}
                </button>
              </div>

              {open && !selecting ? (
                <div className="space-y-3 border-t border-border px-3 pb-3 pt-3">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm md:grid-cols-4">
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Téléphone</dt>
                      <dd className="truncate">{user.phone ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">E-mail</dt>
                      <dd className="truncate">{user.emailIsTechnical ? "—" : user.email}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Solde</dt>
                      <dd>{formatMoney(user.walletBalanceCents, "USD")}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Âge</dt>
                      <dd>{user.ageRange ? `${user.ageRange} ans` : "—"}</dd>
                    </div>
                  </dl>

                  {user.disabledAt ? (
                    <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                      Désactivé le {dateFr(user.disabledAt)}
                      {user.disabledReason ? ` · ${user.disabledReason}` : ""}
                    </p>
                  ) : null}

                  {user.shops.length > 0 ? (
                    <Section icon={Store} title={user.shops.length > 1 ? "Boutiques" : "Boutique"}>
                      {user.shops.map((shop) => (
                        <div key={shop.id} className="flex flex-wrap items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">{shop.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {plural(shop.productsCount, "article")} · {plural(shop.ordersCount, "commande")} ·{" "}
                              {shop.isActive ? "En ligne" : "Désactivée"}
                            </p>
                          </div>
                          <Link href={`/shop/${shop.slug}`} className={LINK_BUTTON}>
                            <ExternalLink className="size-3.5" />
                            Voir
                          </Link>
                          <Button
                            size="sm"
                            variant={shop.isActive ? "outline" : "default"}
                            disabled={busy}
                            onClick={() => void setShopActive(shop.id, !shop.isActive, shop.name)}
                          >
                            {shop.isActive ? "Désactiver" : "Réactiver"}
                          </Button>
                        </div>
                      ))}
                      {user.kyc?.status === "PENDING" ? (
                        <Link href="/shops/kyc" className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                          <ShieldCheck className="size-3.5" />
                          Vérification d&apos;identité à faire
                        </Link>
                      ) : null}
                    </Section>
                  ) : null}

                  {user.courier ? (
                    <Section icon={Truck} title="Livreur">
                      <p className="text-sm">
                        {user.courier.suspended
                          ? `Suspendu${user.courier.suspendedReason ? ` · ${user.courier.suspendedReason}` : ""}`
                          : user.courier.available
                            ? "Disponible"
                            : "Indisponible"}
                        {" · "}
                        {plural(user.courier.deliveriesCount, "course")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {user.courier.company
                          ? `Partenaire : ${user.courier.company.legalName}`
                          : user.courier.shop
                            ? `Livreur de la boutique ${user.courier.shop.name}`
                            : "Livreur indépendant Kwetu Shop"}
                      </p>
                      <Link
                        href={
                          user.courier.company
                            ? `/partner/${user.courier.company.id}/couriers/${user.courier.id}`
                            : "/shops/admin/delivery"
                        }
                        className={cn(LINK_BUTTON, "w-fit")}
                      >
                        <ExternalLink className="size-3.5" />
                        {user.courier.company ? "Fiche livreur" : "Livraison"}
                      </Link>
                    </Section>
                  ) : null}

                  {user.partners.length > 0 ? (
                    <Section icon={Building2} title="Partenaire de livraison">
                      {user.partners.map((partner) => (
                        <div key={partner.id} className="flex flex-wrap items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">{partner.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {partner.role === "owner" ? "Responsable" : "Gestionnaire"} ·{" "}
                              {PARTNER_STATUS[partner.status] ?? partner.status}
                            </p>
                          </div>
                          <Link href={`/partner/${partner.id}`} className={LINK_BUTTON}>
                            <ExternalLink className="size-3.5" />
                            Société
                          </Link>
                        </div>
                      ))}
                    </Section>
                  ) : null}

                  {team ? (
                    <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted-foreground">
                      Compte de l&apos;équipe Kwetu Shop : il ne se modifie, ne se désactive ni ne se supprime d&apos;ici.
                    </p>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    {!team && !self ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          setEditing({
                            id: user.id,
                            name: user.name,
                            email: user.email,
                            phone: user.phone ?? "",
                            dateOfBirth: "",
                          })
                        }
                      >
                        <Pencil className="size-3.5" />
                        Modifier
                      </Button>
                    ) : null}
                    {!self && canResetPassword(viewer?.role, user.role) ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void resetPassword(user)}>
                        <KeyRound className="size-3.5" />
                        Réinitialiser le mot de passe
                      </Button>
                    ) : null}
                    {isOrgOwner && !self && user.memberId && user.role !== "owner" ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggleGifts(user)}>
                        {user.liveAccessGranted ? "Retirer les cadeaux hors live" : "Autoriser les cadeaux hors live"}
                      </Button>
                    ) : null}
                    {isOrgOwner && !self && user.memberId && user.role !== "owner" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void setAdmin(user, user.role !== "admin")}
                      >
                        <UserRound className="size-3.5" />
                        {user.role === "admin" ? "Retirer le rôle admin" : "Rendre admin"}
                      </Button>
                    ) : null}
                    {!team && !self ? (
                      user.disabledAt ? (
                        <Button size="sm" disabled={busy} onClick={() => void enable(user)}>
                          <LockOpen className="size-3.5" />
                          Réactiver
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void disable(user)}>
                          <Lock className="size-3.5" />
                          Désactiver
                        </Button>
                      )
                    ) : null}
                    {!team && !self ? (
                      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(user)}>
                        <Trash2 className="size-3.5" />
                        Supprimer
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {hasMore ? (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            disabled={loading}
            onClick={() => void loadMore()}
          >
            {loading ? "Chargement…" : `Voir plus (${total - users.length} restants)`}
          </Button>
        </div>
      ) : null}

      {selecting && selected.size > 0 ? (
        // Au-dessus de la barre d'onglets du bas (même décalage que le profil).
        <div className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-50 rounded-2xl border border-border bg-popover px-4 py-3 shadow-lg md:left-1/2 md:right-auto md:w-[560px] md:-translate-x-1/2">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-sm font-semibold">{plural(selected.size, "compte")} sélectionné{selected.size > 1 ? "s" : ""}</p>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void bulk("unarchive")}>
              <LockOpen className="size-3.5" />
              Réactiver
            </Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void bulk("archive")}>
              <Lock className="size-3.5" />
              Désactiver
            </Button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-4 sm:items-center">
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-4">
            <h2 className="mb-3 font-heading text-lg font-bold">Modifier le compte</h2>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="edit-name">Nom</Label>
                <Input
                  id="edit-name"
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                  className="bg-surface-2"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-email">E-mail</Label>
                <Input
                  id="edit-email"
                  type="email"
                  value={editing.email}
                  onChange={(event) => setEditing({ ...editing, email: event.target.value })}
                  className="bg-surface-2"
                />
              </div>
              <PhoneField
                id="edit-phone"
                label="Téléphone"
                required={false}
                value={editing.phone}
                onChange={(phone) => setEditing({ ...editing, phone })}
              />
              <div className="space-y-1">
                <Label htmlFor="edit-birth">Date de naissance (d&apos;après la pièce d&apos;identité)</Label>
                <Input
                  id="edit-birth"
                  type="date"
                  value={editing.dateOfBirth}
                  onChange={(event) => setEditing({ ...editing, dateOfBirth: event.target.value })}
                  className="bg-surface-2"
                />
                <p className="text-[11px] text-muted-foreground">Laisse vide pour ne pas la changer.</p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={closeEditing}>
                Annuler
              </Button>
              <Button
                className="flex-[2]"
                disabled={busy || editing.name.trim().length < 2}
                onClick={() => void saveEdit()}
              >
                {busy ? "…" : "Enregistrer"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog />
      <PromptDialog />
    </div>
  );
}
