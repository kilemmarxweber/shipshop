"use client";

import type { LiveInfo } from "@/components/events/live-types";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import {
  clearPaymentIdempotencyKey,
  fetchPaymentJson,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

/**
 * Continuer à regarder : un billet de l'événement, ou un forfait jour / mois.
 * Événement passé : la rediffusion s'achète à l'unité.
 */
export function LivePaywall({
  info,
  title,
  onPaid,
}: {
  info: LiveInfo;
  title: string;
  onPaid: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const { passes, ticket, event } = info;
  // Un forfait pris aujourd'hui n'ouvre pas un événement passé : seule la rediffusion se vend.
  const replay = info.state === "REPLAY";
  const offers = (
    replay
      ? [{ kind: "REPLAY" as const, label: "Revoir cet événement", hint: "La rediffusion, sans limite", cents: passes.replayCents ?? 0 }]
      : [
          { kind: "DAY" as const, label: "Forfait jour", hint: "Tous les directs pendant 24 h", cents: passes.dayCents },
          { kind: "MONTH" as const, label: "Forfait mois", hint: "Tous les directs pendant 30 jours", cents: passes.monthCents },
        ]
  ).filter((offer) => offer.cents > 0);

  async function buy(kind: "DAY" | "MONTH" | "REPLAY", cents: number) {
    if (!accepted) {
      toast.error("Coche « non remboursable » avant de payer");
      return;
    }
    setBusy(true);
    // La clé d'un achat de rediffusion est propre à l'événement.
    const eventId = kind === "REPLAY" ? event.id : undefined;
    const intent = eventId ? `live-pass:${kind}:${eventId}` : `live-pass:${kind}`;
    try {
      const { res, data } = await fetchPaymentJson<{ error?: string }>("/api/live-passes", {
        method: "POST",
        idempotencyKey: paymentIdempotencyKey(intent),
        replayScope: "LIVE_PASS",
        pin: { title: eventId ? "Revoir l’événement" : "Forfait direct", amounts: [{ currency: "USD", cents }] },
        body: JSON.stringify({ kind, eventId, acceptedNonRefundable: true }),
      });
      setBusy(false);
      if (!res.ok) {
        toast.error(data?.error ?? "Achat impossible");
        return;
      }
      clearPaymentIdempotencyKey(intent);
      notifyWalletUpdated();
      toast.success(eventId ? "Rediffusion débloquée" : "Forfait activé");
      onPaid();
    } catch (error) {
      setBusy(false);
      toast.error(error instanceof Error ? error.message : "Achat impossible");
    }
  }

  return (
    <section className="rounded-2xl border border-border p-4">
      <h2 className="font-heading text-base font-bold">{title}</h2>
      {ticket.onSale && ticket.fromCents !== null ? (
        <Link
          href={`/events/${event.id}`}
          className="mt-3 flex items-center justify-between rounded-xl border border-primary bg-primary/10 px-3 py-3"
        >
          <span>
            <span className="block font-medium">Billet de l’événement</span>
            <span className="text-xs text-muted-foreground">Ce direct et sa rediffusion</span>
          </span>
          <span className="font-semibold">dès {formatMoney(ticket.fromCents, event.currency)}</span>
        </Link>
      ) : null}
      {offers.map((offer) => (
        <button
          key={offer.kind}
          type="button"
          disabled={busy}
          onClick={() => void buy(offer.kind, offer.cents)}
          className="mt-2 flex w-full items-center justify-between rounded-xl border border-border px-3 py-3 text-left disabled:opacity-60"
        >
          <span>
            <span className="block font-medium">{offer.label}</span>
            <span className="text-xs text-muted-foreground">{offer.hint}</span>
          </span>
          <span className="font-semibold">{formatMoney(offer.cents, "USD")}</span>
        </button>
      ))}
      {offers.length ? (
        <label className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
          <span>
            {replay
              ? "Une rediffusion payée n’est pas remboursable."
              : "Un forfait payé n’est pas remboursable. Un direct annulé le prolonge d’un jour."}
          </span>
        </label>
      ) : null}
      {!offers.length && !(ticket.onSale && ticket.fromCents !== null) ? (
        <p className="mt-2 text-sm text-muted-foreground">Aucun billet ni forfait n’est en vente pour le moment.</p>
      ) : null}
      {busy ? (
        <Button className="mt-3 w-full" disabled>
          Paiement en cours…
        </Button>
      ) : null}
    </section>
  );
}
