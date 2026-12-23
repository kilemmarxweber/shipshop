"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchJson } from "@/lib/fetch-json";
import { useResource } from "@/lib/use-resource";
import { Bike, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type Proposal = {
  courier: { id: string; name: string; address: string | null };
  reason: "FREE" | "SAME_AREA" | "NEAREST_BUSY";
  activeOrders: number;
  eta: { etaText: string; distanceKm: number; pickupKm?: number };
};

type Options = {
  proposals?: Proposal[];
  current?: { id: string; name: string } | null;
  canChange?: boolean;
  scope?: "staff" | "partner";
  error?: string;
};

const REASON: Record<Proposal["reason"], string> = {
  FREE: "Libre",
  SAME_AREA: "Déjà dans le coin",
  NEAREST_BUSY: "Occupé",
};

async function loadOptions(orderId: string) {
  const { res, data } = await fetchJson<Options>(`/api/orders/${orderId}/assign-courier`, {
    cache: "no-store",
  });
  if (!res.ok || !data) throw new Error(data?.error ?? "Livreurs non chargés");
  return data;
}

function etaText(proposal: Proposal) {
  const { eta } = proposal;
  return eta.pickupKm != null
    ? `à ${eta.pickupKm} km de la boutique · livraison ≈ ${eta.etaText}`
    : `${eta.distanceKm} km · ≈ ${eta.etaText}`;
}

/**
 * Changer le livreur d'une commande pas encore récupérée : livreurs proches
 * classés par le serveur (ceux du partenaire seulement pour un partenaire).
 */
export function ChangeCourierDialog({
  orderId,
  title,
  onClose,
  onDone,
}: {
  orderId: string;
  /** Article, pour savoir de quelle course on parle. */
  title?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const options = useResource(`change-courier:${orderId}`, () => loadOptions(orderId));
  const [busy, setBusy] = useState<string | null>(null);
  const data = options.data;
  const partner = data?.scope === "partner";

  async function choose(courierId: string | null) {
    setBusy(courierId ?? "auto");
    const { res, data: next } = await fetchJson<{
      error?: string;
      order?: { courier?: { name: string } | null };
    }>(`/api/orders/${orderId}/assign-courier`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(courierId ? { courierId } : { auto: true }),
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(next?.error ?? "Changement impossible");
      return;
    }
    toast.success(`Course confiée à ${next?.order?.courier?.name ?? "un nouveau livreur"}`);
    onDone();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="bg-surface max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Changer de livreur</DialogTitle>
          <DialogDescription>
            {[
              title,
              data ? (data.current ? `Actuellement : ${data.current.name}` : "Aucun livreur pour le moment") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </DialogHeader>

        {options.loading ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Recherche des livreurs proches…
          </p>
        ) : !data ? (
          <div className="space-y-2 py-2">
            <p className="text-sm text-muted-foreground">{options.error}</p>
            <Button size="sm" variant="outline" onClick={options.retry}>
              Réessayer
            </Button>
          </div>
        ) : !data.canChange ? (
          <p className="rounded-xl bg-muted px-3 py-2.5 text-sm">
            Le livreur a déjà récupéré le colis : impossible de changer de livreur.
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {partner ? "Vos livreurs disponibles, " : "Livreurs disponibles, "}
              du mieux placé au moins bien placé. Le livreur actuel est prévenu qu&apos;il n&apos;a plus
              cette course.
            </p>
            {data.proposals?.length ? (
              <ul className="space-y-2">
                {data.proposals.map((row) => (
                  <li
                    key={row.courier.id}
                    className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5"
                  >
                    <Bike className="size-5 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{row.courier.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {REASON[row.reason]}
                        {row.activeOrders ? ` · ${row.activeOrders} en cours` : ""} · {etaText(row)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      disabled={Boolean(busy)}
                      onClick={() => void choose(row.courier.id)}
                    >
                      {busy === row.courier.id ? <Loader2 className="size-3.5 animate-spin" /> : "Choisir"}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl bg-muted px-3 py-2.5 text-sm">
                {partner
                  ? "Aucun autre de vos livreurs n'est disponible près de cette course."
                  : "Aucun autre livreur disponible près de cette course."}
              </p>
            )}
            {data.proposals?.length ? (
              <Button
                variant="outline"
                className="w-full"
                disabled={Boolean(busy)}
                onClick={() => void choose(null)}
              >
                {busy === "auto" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                Choisir automatiquement le mieux placé
              </Button>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
