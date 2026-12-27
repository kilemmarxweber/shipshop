"use client";

import { ShipButton } from "@/components/ship-button";
import { fetchJson } from "@/lib/fetch-json";
import type { ComingBack } from "@/lib/shipments/client";
import { useState } from "react";
import { toast } from "sonner";

/** Livraison échouée : le point de retrait accepte le retour, puis confirme qu'il a le colis. */
export function ParcelBack({
  back,
  courier,
  disabled,
  onChanged,
}: {
  back: ComingBack;
  courier: string;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<"authorize" | "confirm" | null>(null);

  async function send(step: "authorize" | "confirm", orderIds: string[], done: string) {
    setBusy(step);
    let error: string | null = null;
    for (const id of orderIds) {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/orders/${id}/${step}-return`, { method: "POST" });
      if (!res.ok) error = data?.error ?? "Opération impossible";
    }
    setBusy(null);
    if (error) toast.error(error);
    else toast.success(done);
    onChanged();
  }

  return (
    <div className="space-y-2">
      <p role="status" className="text-sm leading-relaxed">
        {back.asked.length
          ? `${courier} n’a pas pu livrer et demande à rapporter le colis.`
          : back.authorized
            ? `Retour autorisé : confirmez quand ${courier} vous a remis le colis.`
            : `Livraison échouée : ${courier} a encore le colis.`}
      </p>
      {back.asked.length ? (
        <ShipButton
          label="Autoriser le retour"
          variant="green"
          busy={busy === "authorize"}
          disabled={disabled || busy !== null}
          onClick={() => void send("authorize", back.asked, "Retour autorisé : le livreur est prévenu")}
        />
      ) : null}
      <ShipButton
        label="J’ai le colis rapporté en main"
        variant={back.asked.length ? "ghost" : "green"}
        busy={busy === "confirm"}
        disabled={disabled || busy !== null}
        onClick={() => void send("confirm", back.orderIds, "Retour confirmé")}
      />
    </div>
  );
}
