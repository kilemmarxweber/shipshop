"use client";

import { Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { ROLE_HINTS, ROLE_LABELS, type ShopActorRole, type ShopRole } from "@/lib/business/roles";
import { fetchJson } from "@/lib/fetch-json";
import { fetchMyShops } from "@/lib/my-shops";

export type TeamInvitation = {
  id: string;
  shop: { id: string; name: string; slug: string; logoUrl?: string | null };
  role: ShopRole;
  invitedBy: string | null;
  invitedAt: string;
};

/** Boutique de `/api/shops?mine=1&team=1` : le rôle du compte dans chacune. */
export type TeamShopAccess = {
  id: string;
  myRole?: ShopActorRole;
  permissions?: string[];
};

export function isTeamShop(shop: TeamShopAccess) {
  return Boolean(shop.myRole && shop.myRole !== "OWNER" && shop.myRole !== "PLATFORM");
}

/** Invitations reçues, relues à la demande (après une réponse). */
export function useTeamInvitations(enabled = true) {
  const [invitations, setInvitations] = useState<TeamInvitation[] | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetchJson<{ invitations?: TeamInvitation[] }>("/api/team-invitations").then(({ res, data }) => {
      if (alive) setInvitations(res.ok ? (data?.invitations ?? []) : []);
    });
    return () => {
      alive = false;
    };
  }, [enabled, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { invitations, reload };
}

/**
 * Boutiques où le compte est équipier et invitations en attente : de quoi
 * montrer l'entrée « Équipes de boutiques » à un compte sans boutique à lui.
 */
export function useTeamPresence(enabled = true) {
  const { invitations } = useTeamInvitations(enabled);
  const [teamShops, setTeamShops] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetchMyShops<{ shops?: TeamShopAccess[] }>({ team: true }).then(({ res, data }) => {
      if (alive && res.ok) setTeamShops((data?.shops ?? []).filter(isTeamShop).length);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return { invitations: invitations?.length ?? 0, teamShops };
}

/**
 * Invitations à rejoindre l'équipe d'une boutique : accepter ou refuser.
 * Rien n'est affiché quand il n'y en a pas (sauf `emptyText`).
 */
export function TeamInvitationsList({
  emptyText,
  onAnswered,
}: {
  emptyText?: string;
  /** Après une réponse : la boutique acceptée apparaît dans la liste. */
  onAnswered?: () => void | Promise<void>;
}) {
  const { invitations, reload } = useTeamInvitations();
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  async function answer(invite: TeamInvitation, accept: boolean) {
    if (!accept) {
      const sure = await confirm({
        title: "Refuser l’invitation ?",
        description: `Tu ne rejoindras pas l’équipe de ${invite.shop.name}.`,
        confirmLabel: "Refuser",
        cancelLabel: "Retour",
      });
      if (!sure) return;
    }
    setBusy(invite.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/team-invitations/${invite.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: accept ? "accept" : "decline" }),
      });
      if (!res.ok) {
        toast.error(data?.error ?? "Réponse impossible");
      } else {
        toast.success(accept ? `Tu fais partie de l’équipe de ${invite.shop.name}` : "Invitation refusée");
        await onAnswered?.();
      }
      reload();
    } finally {
      setBusy(null);
    }
  }

  if (invitations === null) return null;
  if (!invitations.length) {
    return emptyText ? <p className="py-12 text-center text-sm text-muted-foreground">{emptyText}</p> : null;
  }

  return (
    <div className="space-y-2">
      {invitations.map((invite) => (
        <article key={invite.id} className="overflow-hidden rounded-2xl border border-[#f5a524] bg-card">
          <div className="flex items-center gap-3 p-3.5">
            <span className="grid size-[42px] shrink-0 place-items-center overflow-hidden rounded-xl bg-primary text-primary-foreground">
              {invite.shop.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={invite.shop.logoUrl} alt="" className="size-full object-cover" />
              ) : (
                <Users aria-hidden className="size-5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-extrabold">Rejoindre {invite.shop.name}</p>
              <p className="text-xs text-muted-foreground">
                {invite.invitedBy ? `${invite.invitedBy} te propose : ` : "Rôle proposé : "}
                {ROLE_LABELS[invite.role]}
              </p>
              <p className="text-xs text-muted-foreground">{ROLE_HINTS[invite.role]}</p>
            </div>
          </div>
          <div className="flex gap-2 border-t border-[rgba(127,127,140,0.22)] p-3">
            <Button
              variant="outline"
              className="h-11 flex-1 rounded-xl font-bold"
              disabled={busy != null}
              onClick={() => void answer(invite, false)}
            >
              Refuser
            </Button>
            <Button
              className="h-11 flex-1 rounded-xl font-bold"
              disabled={busy != null}
              onClick={() => void answer(invite, true)}
            >
              {busy === invite.id ? "…" : "Accepter"}
            </Button>
          </div>
        </article>
      ))}
      <ConfirmDialog />
    </div>
  );
}
