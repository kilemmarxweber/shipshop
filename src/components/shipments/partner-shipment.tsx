"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { PageLoader } from "@/components/page-loader";
import { ShipButton } from "@/components/ship-button";
import { CallLink, MODE_ICON, PartnerPlace, ShipmentHistory, ShipmentSteps } from "@/components/shipments/parts";
import { PartnerActions } from "@/components/shipments/partner-actions";
import { ProblemForm } from "@/components/shipments/problem-form";
import { useShipment } from "@/components/shipments/use-shipment";
import { formatWeight } from "@/lib/product-measures";
import { OPEN_SHIPMENTS, SHIPMENT_STATUS_LABEL } from "@/lib/shipments/rules";
import { MODE_LABEL } from "@/lib/transport/rules";
import { formatMoney } from "@/lib/utils";

/** Un colis confié au partenaire de destination : l'action attendue d'abord. */
export function PartnerShipment({ id }: { id: string }) {
  const { shipment, failed, busy, error, setError, load, run } = useShipment(id);
  const [problem, setProblem] = useState<"late" | "problem" | null>(null);
  const open = shipment ? OPEN_SHIPMENTS.includes(shipment.status) : false;

  // Paiement du client, étapes du livreur : la page suit sans être rechargée.
  const refresh = useEffectEvent(() => {
    if (document.visibilityState === "visible" && !busy) void load();
  });
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [open]);

  if (!shipment) {
    return failed ? (
      <div role="alert" className="mx-auto max-w-sm space-y-3 px-4 py-12 text-center text-sm">
        <p className="text-muted-foreground">{failed}</p>
        <ShipButton label="Réessayer" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <PageLoader />
    );
  }

  const { status, recipient, partner, parcel, delivery, orders } = shipment;
  const Icon = MODE_ICON[shipment.quote?.mode ?? shipment.preferredMode];
  const act = (body: object, done: string) =>
    void run(body, done).then((ok) => {
      if (ok) setProblem(null);
    });
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pt-1.5 pb-10">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Icon aria-hidden className="size-5" />
        </span>
        <div className="min-w-0" role="status">
          <h1 className="font-heading text-xl leading-tight font-extrabold">{SHIPMENT_STATUS_LABEL[status]}</h1>
          <p className="text-xs text-muted-foreground">
            {shipment.from} → {shipment.to} · {shipment.shop.name}
          </p>
        </div>
      </div>
      <ShipmentSteps status={status} />

      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      {problem ? (
        <ProblemForm
          late={problem === "late"}
          busy={busy}
          onSubmit={act}
          onBack={() => {
            setError(null);
            setProblem(null);
          }}
        />
      ) : (
        <div className="space-y-3">
          <PartnerActions
            key={`${status}-${partner?.id ?? ""}`}
            shipment={shipment}
            busy={busy}
            run={act}
            onChanged={() => void load()}
          />
        </div>
      )}

      <section aria-label="Colis" className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
        <div className="space-y-1">
          {orders.map((order) => (
            <p key={order.id} className="font-semibold break-words">
              {order.quantity > 1 ? `${order.quantity} × ` : ""}
              {order.title}
            </p>
          ))}
          <p className="text-xs text-muted-foreground">
            {[
              MODE_LABEL[shipment.quote?.mode ?? shipment.preferredMode],
              parcel && formatWeight(parcel.weightGrams),
              parcel && parcel.count > 1 ? `${parcel.count} colis` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {shipment.carrierReference ? (
          <p>
            Référence du transporteur : <strong className="break-all">{shipment.carrierReference}</strong>
          </p>
        ) : null}
        {recipient ? (
          <div className="flex items-start gap-3 border-t border-border pt-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">Client</p>
              <p className="font-bold break-words">{recipient.name}</p>
              <p className="break-words text-muted-foreground">{recipient.address}</p>
            </div>
            {recipient.phone ? <CallLink phone={recipient.phone} name={recipient.name} /> : null}
          </div>
        ) : null}
        {delivery.paidCents > 0 ? (
          <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
            Livraison à domicile payée : {formatMoney(delivery.paidCents, delivery.currency)}. Votre part est versée sur
            le portefeuille de la société quand le client confirme la réception.
          </p>
        ) : null}
      </section>
      {partner ? <PartnerPlace partner={partner} /> : null}

      {!problem && shipment.actions.includes("problem") ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <ShipButton label="Signaler un retard" variant="ghost" disabled={busy} onClick={() => setProblem("late")} />
          <ShipButton label="Signaler un problème" variant="ghost" disabled={busy} onClick={() => setProblem("problem")} />
        </div>
      ) : null}
      <ShipmentHistory events={shipment.events} />
    </div>
  );
}
