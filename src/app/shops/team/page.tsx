"use client";

import { Hourglass, KeyRound, User } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PhoneField } from "@/components/phone-field";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import {
  canAssignRole,
  ROLE_HINTS,
  ROLE_LABELS,
  SHOP_ROLES,
  type ShopActorRole,
  type ShopRole,
} from "@/lib/business/roles";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

type Member = {
  id: string;
  userId: string;
  name: string;
  contact: string | null;
  role: ShopRole;
  status: "INVITED" | "ACTIVE";
  invitedAt: string;
  isMe?: boolean;
  canEdit: boolean;
};

type TeamEvent = {
  id: string;
  action: string;
  role: ShopRole | null;
  previousRole: ShopRole | null;
  actor: string | null;
  target: string | null;
  createdAt: string;
};

type Team = {
  shop: { id: string; name: string; slug: string };
  myRole: ShopActorRole;
  owner: { id: string; name: string } | null;
  members: Member[];
  events: TeamEvent[];
};

function eventText(event: TeamEvent) {
  const who = event.target ?? "Un compte";
  const by = event.actor ?? "Quelqu’un";
  const role = event.role ? ROLE_LABELS[event.role] : "";
  switch (event.action) {
    case "INVITED":
      return `${by} a invité ${who} · ${role}`;
    case "ACCEPTED":
      return `${who} a rejoint l’équipe · ${role}`;
    case "DECLINED":
      return `${who} a refusé l’invitation`;
    case "ROLE_CHANGED":
      return `${by} : ${who} passe de « ${event.previousRole ? ROLE_LABELS[event.previousRole] : "?"} » à « ${role} »`;
    case "CANCELLED":
      return `${by} a annulé l’invitation de ${who}`;
    case "REMOVED":
      return `${by} a retiré ${who} de l’équipe`;
    case "LEFT":
      return `${who} a quitté l’équipe`;
    default:
      return `${who} · ${event.action}`;
  }
}

function when(iso: string) {
  const date = new Date(iso);
  return `${date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} · ${date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

async function fetchTeam(shopId: string): Promise<{ team: Team } | { error: string }> {
  if (!shopId) return { error: "Boutique introuvable" };
  const { res, data } = await fetchJson<Team & { error?: string }>(`/api/shops/${encodeURIComponent(shopId)}/team`);
  if (!res.ok || !data) return { error: data?.error ?? "Équipe indisponible" };
  return { team: data };
}

/**
 * Équipe d'une boutique : inviter un compte (téléphone ou e-mail) avec un rôle,
 * changer un rôle, retirer, et le journal. Propriétaire et administrateurs
 * seulement : le serveur refuse les autres. Même écran que l'app.
 */
function ShopTeamInner() {
  usePageBack({ fallbackHref: "/shops" });
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const shopId = useSearchParams().get("shopId") ?? "";
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contact, setContact] = useState("");
  const [role, setRole] = useState<ShopRole | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [allEvents, setAllEvents] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  const apply = useCallback((result: Awaited<ReturnType<typeof fetchTeam>>) => {
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setTeam(result.team);
  }, []);
  const load = useCallback(async () => apply(await fetchTeam(shopId)), [apply, shopId]);

  useEffect(() => {
    if (!session?.user?.id) return;
    let alive = true;
    void fetchTeam(shopId).then((result) => {
      if (alive) apply(result);
    });
    return () => {
      alive = false;
    };
  }, [session?.user?.id, shopId, apply]);

  const roles = team ? SHOP_ROLES.filter((item) => canAssignRole(team.myRole, item)) : [];
  const canInvite = Boolean(contact.trim() && role) && busy == null;

  async function send(path: string, init: RequestInit, done: string, failed: string) {
    const { res, data } = await fetchJson<{ error?: string }>(path, {
      ...init,
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) {
      toast.error(data?.error ?? failed);
      return false;
    }
    toast.success(done);
    return true;
  }

  async function invite() {
    if (!team || !role || !contact.trim()) return;
    setBusy("invite");
    try {
      const ok = await send(
        `/api/shops/${team.shop.slug}/team`,
        { method: "POST", body: JSON.stringify({ contact: contact.trim(), role }) },
        "Invitation envoyée",
        "Invitation impossible",
      );
      if (ok) {
        setContact("");
        setRole(null);
        await load();
      }
    } finally {
      setBusy(null);
    }
  }

  async function changeRole(member: Member, next: ShopRole) {
    if (!team || next === member.role) return;
    setBusy(member.id);
    try {
      const ok = await send(
        `/api/shops/${team.shop.slug}/team/${member.id}`,
        { method: "PATCH", body: JSON.stringify({ role: next }) },
        `${member.name} : ${ROLE_LABELS[next]}`,
        "Rôle non modifié",
      );
      if (ok) await load();
    } finally {
      setBusy(null);
    }
  }

  async function remove(member: Member) {
    if (!team) return;
    const invited = member.status === "INVITED";
    const sure = await confirm({
      title: member.isMe ? "Quitter l’équipe ?" : invited ? "Annuler l’invitation ?" : `Retirer ${member.name} ?`,
      description: member.isMe
        ? `Tu n’auras plus accès à ${team.shop.name}.`
        : invited
          ? `${member.name} ne pourra plus l’accepter.`
          : `${member.name} n’aura plus accès à ${team.shop.name}. Ses actions passées restent au journal.`,
      confirmLabel: member.isMe ? "Quitter" : invited ? "Annuler l’invitation" : "Retirer",
      cancelLabel: "Retour",
    });
    if (!sure) return;
    setBusy(member.id);
    try {
      const ok = await send(
        `/api/shops/${team.shop.slug}/team/${member.isMe ? "me" : member.id}`,
        { method: "DELETE" },
        member.isMe ? "Tu as quitté l’équipe" : invited ? "Invitation annulée" : "Retiré de l’équipe",
        "Retrait impossible",
      );
      if (!ok) return;
      if (member.isMe) {
        router.replace("/shops");
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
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
  if (error) {
    return <p className="px-5 py-16 text-center text-sm text-muted-foreground">{error}</p>;
  }
  if (!team) return <PageLoader />;

  const events = allEvents ? team.events : team.events.slice(0, 6);

  return (
    <div className="mx-auto max-w-xl space-y-3 px-4 pb-10 md:px-8">
      <div>
        <h1 className="font-heading text-2xl font-extrabold">Équipe</h1>
        <p className="text-[13px] text-muted-foreground">
          {team.shop.name} · toi : {ROLE_LABELS[team.myRole]}
        </p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
        <div className="flex items-start gap-3 px-3.5 py-3">
          <KeyRound aria-hidden className="mt-0.5 size-[18px] shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{team.owner?.name ?? "Propriétaire"}</p>
            <p className="text-xs text-muted-foreground">
              Propriétaire : seul à gérer l’argent, les réglages, ShipDeal et les expéditions.
            </p>
          </div>
        </div>
        {team.members.map((member) => {
          const invited = member.status === "INVITED";
          const Icon = invited ? Hourglass : User;
          return (
            <div key={member.id} className="flex items-start gap-3 border-t border-[rgba(127,127,140,0.22)] px-3.5 py-3">
              <Icon
                aria-hidden
                className={cn("mt-0.5 size-[18px] shrink-0", invited ? "text-[#f5a524]" : "text-muted-foreground")}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">
                  {member.name}
                  {member.isMe ? " (toi)" : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[ROLE_LABELS[member.role], member.contact].filter(Boolean).join(" · ")}
                </p>
                {invited ? <p className="text-xs text-[#f5a524]">Invitation en attente de réponse</p> : null}
                {member.canEdit || member.isMe ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {member.canEdit && !invited ? (
                      <select
                        aria-label={`Rôle de ${member.name}`}
                        value={member.role}
                        disabled={busy != null}
                        onChange={(e) => void changeRole(member, e.target.value as ShopRole)}
                        className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-bold"
                      >
                        {roles.map((item) => (
                          <option key={item} value={item}>
                            {ROLE_LABELS[item]}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 rounded-lg text-xs font-bold text-destructive"
                      disabled={busy != null}
                      onClick={() => void remove(member)}
                    >
                      {member.isMe ? "Quitter" : invited ? "Annuler l’invitation" : "Retirer"}
                    </Button>
                    {busy === member.id ? <span className="text-xs text-muted-foreground">…</span> : null}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
        {team.members.length === 0 ? (
          <p className="border-t border-[rgba(127,127,140,0.22)] px-3.5 py-3 text-xs text-muted-foreground">
            Personne d’autre pour l’instant. Invite quelqu’un pour t’aider à gérer la boutique.
          </p>
        ) : null}
      </section>

      {roles.length ? (
        <section className="space-y-2.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
          <h2 className="text-base font-extrabold">Inviter quelqu’un</h2>
          <p className="text-xs text-muted-foreground">
            La personne doit déjà avoir un compte Kuetu Shop. Elle n’a aucun accès tant qu’elle n’a pas accepté.
          </p>
          <PhoneField
            id="team-contact"
            label="Téléphone ou e-mail du compte"
            value={contact}
            onChange={setContact}
            emailOrPhone
            required={false}
            autoComplete="off"
          />
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-bold text-muted-foreground">Rôle</legend>
            {roles.map((item) => (
              <label
                key={item}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5",
                  role === item ? "border-primary" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="team-role"
                  value={item}
                  checked={role === item}
                  onChange={() => setRole(item)}
                  className="mt-1 accent-[var(--primary)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">{ROLE_LABELS[item]}</span>
                  <span className="block text-xs text-muted-foreground">{ROLE_HINTS[item]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button className="h-12 w-full rounded-xl text-[15px] font-extrabold" disabled={!canInvite} onClick={() => void invite()}>
            {busy === "invite" ? "Envoi…" : "Envoyer l’invitation"}
          </Button>
        </section>
      ) : null}

      {team.events.length ? (
        <section className="space-y-2 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
          <h2 className="text-base font-extrabold">Journal</h2>
          {events.map((event) => (
            <div key={event.id}>
              <p className="text-xs">{eventText(event)}</p>
              <p className="text-[11px] text-muted-foreground">{when(event.createdAt)}</p>
            </div>
          ))}
          {team.events.length > events.length ? (
            <button type="button" className="text-xs font-bold text-primary" onClick={() => setAllEvents(true)}>
              Voir tout ({team.events.length})
            </button>
          ) : null}
        </section>
      ) : null}
      <ConfirmDialog />
    </div>
  );
}

export default function ShopTeamPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ShopTeamInner />
    </Suspense>
  );
}
