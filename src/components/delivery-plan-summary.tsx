"use client";

import { Bike, GitMerge } from "lucide-react";
import type { CartPlanView } from "@/lib/delivery/cart-plan-view";
import { formatDistanceM } from "@/lib/delivery-tracking-client";
import { formatMoney } from "@/lib/utils";

/** Qui apporte quoi, à quel prix : montré avant de payer. */
export function DeliveryPlanSummary({ plan }: { plan: CartPlanView }) {
  const { missions, collects } = plan;
  const several = missions.reduce((sum, mission) => sum + mission.shops.length, 0) > 1;
  if (!several && collects.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="font-heading text-sm font-bold">
        {missions.length > 1 ? `${missions.length} livreurs, un seul code à la réception` : "Votre livraison"}
      </p>
      {missions.map((mission, index) => (
        <div key={mission.key} className="rounded-xl border border-border bg-surface-2 p-3 text-xs">
          <div className="flex items-center gap-2">
            <Bike className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 font-semibold">
              {mission.selfDelivery ? "La boutique livre elle-même" : `Livreur ${index + 1}`}
            </span>
            {mission.feeCents != null && mission.currency ? (
              <span className="font-bold">{formatMoney(mission.feeCents, mission.currency)}</span>
            ) : null}
          </div>
          <p className="mt-1 text-muted-foreground">
            {mission.shops.map((shop) => shop.name).join(" → ")} → vous · {formatDistanceM(mission.distanceKm * 1000)} à vol d’oiseau · environ{" "}
            {mission.etaMinutes} min
          </p>
          {mission.feeCents == null ? (
            <p className="text-muted-foreground">
              {mission.shops.map((shop) => `${shop.name} : ${formatMoney(shop.feeCents, shop.currency)}`).join(" · ")}
            </p>
          ) : null}
          {mission.courier || mission.selfDelivery ? null : (
            <p className="text-amber-500">Aucun livreur libre pour l’instant : il sera choisi dès que possible.</p>
          )}
        </div>
      ))}
      {collects.map((collect) => (
        <div key={collect.key} className="rounded-xl border border-border bg-surface-2 p-3 text-xs">
          <div className="flex items-center gap-2">
            <GitMerge className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 font-semibold">
              Un seul envoi {collect.from} → {collect.to}
            </span>
            <span className="font-bold">{formatMoney(collect.feeCents, collect.currency)}</span>
          </div>
          <p className="mt-1 text-muted-foreground">
            Un livreur porte le colis de {collect.shops.join(", ")} chez {collect.lead}, qui expédie le tout. Transport
            évité : environ {formatMoney(collect.savingCents, collect.currency)}.
          </p>
        </div>
      ))}
    </div>
  );
}
