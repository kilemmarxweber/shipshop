"use client";

import { Bus, Car, MapPin, Motorbike, Phone, Plane, type LucideIcon } from "lucide-react";
import { formatWeight } from "@/lib/product-measures";
import { ACTOR_LABEL, type ShipmentQuoteView, type ShipmentStatus, type ShipmentView } from "@/lib/shipments/rules";
import { delayText, MODE_LABEL, type TransportMode } from "@/lib/transport/rules";
import { cn, formatMoney } from "@/lib/utils";

export const MODE_ICON: Record<TransportMode, LucideIcon> = { BUS: Bus, VEHICLE: Car, MOTO: Motorbike, PLANE: Plane };

const STEPS = ["Pesée", "Accord", "Départ", "Arrivée", "Reçu"];
/** Nombre d'étapes terminées. */
const DONE: Record<ShipmentStatus, number> = {
  TO_WEIGH: 0,
  QUOTED: 1,
  DECLINED: 1,
  READY: 2,
  IN_TRANSIT: 3,
  ARRIVED: 4,
  AT_PARTNER: 4,
  TO_DELIVER: 4,
  DELIVERING: 4,
  RECEIVED: 5,
  CANCELLED: 0,
};

export function ShipmentSteps({ status }: { status: ShipmentStatus }) {
  if (status === "CANCELLED") return null;
  const done = DONE[status];
  // Livraison à domicile demandée : la dernière étape est la livraison.
  const steps = status === "TO_DELIVER" || status === "DELIVERING" ? [...STEPS.slice(0, 4), "Livraison"] : STEPS;
  return (
    <ol className="grid grid-cols-5 gap-1.5" aria-label="Étapes de l’envoi">
      {steps.map((step, index) => (
        <li key={step} aria-current={index === done ? "step" : undefined} className="min-w-0 space-y-1">
          <span
            className={cn(
              "block h-1.5 rounded-full",
              index < done ? "bg-trust" : index === done ? "bg-primary" : "bg-foreground/15",
            )}
          />
          <span
            className={cn(
              "block truncate text-center text-[11px]",
              index === done ? "font-bold" : "text-muted-foreground",
            )}
          >
            {step}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium break-words">{children}</dd>
    </div>
  );
}

/** Le prix, et comment il a été calculé. */
export function QuoteDetails({ quote }: { quote: ShipmentQuoteView }) {
  const delay = delayText(quote.minDays, quote.maxDays);
  const already = quote.totalCents - quote.dueCents;
  const detailed = quote.customsCents > 0 || quote.feesCents > 0;
  return (
    <dl className="space-y-1 text-sm">
      <Row label="Transport">
        {[MODE_LABEL[quote.mode], quote.providerName].filter(Boolean).join(" · ")}
      </Row>
      <Row label="Poids confirmé">
        {formatWeight(quote.weightGrams)}
        {quote.parcels.length > 1 ? ` · ${quote.parcels.length} colis` : ""}
      </Row>
      {quote.billableGrams > quote.weightGrams ? (
        <Row label="Poids facturé (volume)">{formatWeight(quote.billableGrams)}</Row>
      ) : null}
      <Row label="Tarif">
        {quote.pricePerKgCents == null
          ? "Sur devis du transporteur"
          : `${formatMoney(quote.pricePerKgCents, quote.currency)} / kg`}
      </Row>
      {delay ? <Row label="Délai">{delay}</Row> : null}
      <Row label="Prix du transport">{formatMoney(quote.amountCents, quote.currency)}</Row>
      {detailed ? (
        <>
          <Row label="Douane et formalités">{formatMoney(quote.customsCents, quote.currency)}</Row>
          {quote.feesCents > 0 ? (
            <Row label={quote.feesLabel ?? "Autres frais"}>{formatMoney(quote.feesCents, quote.currency)}</Row>
          ) : null}
          <Row label="Total">{formatMoney(quote.totalCents, quote.currency)}</Row>
        </>
      ) : null}
      {already > 0 ? (
        <>
          <Row label="Déjà payé">{formatMoney(already, quote.currency)}</Row>
          <Row label="Complément">{formatMoney(quote.dueCents, quote.currency)}</Row>
        </>
      ) : null}
      {quote.note ? <p className="pt-1 text-xs break-words text-muted-foreground">« {quote.note} »</p> : null}
    </dl>
  );
}

export function ShipmentHistory({ events }: { events: ShipmentView["events"] }) {
  return (
    <section aria-label="Historique de l’envoi">
      <h3 className="mb-2 text-xs font-bold">Historique</h3>
      <ol className="space-y-2.5 border-l border-border pl-3">
        {events.map((event) => (
          <li key={event.id} className="text-xs">
            <p className="font-semibold">{event.label}</p>
            {event.note ? <p className="break-words text-muted-foreground">{event.note}</p> : null}
            {event.reference ? <p className="break-words text-muted-foreground">Référence : {event.reference}</p> : null}
            <p className="text-[11px] text-muted-foreground">
              {new Date(event.createdAt).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}
              {event.by ? ` · ${ACTOR_LABEL[event.by]}` : ""}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Point de retrait du partenaire, avec son téléphone. */
export function PartnerPlace({ partner, children }: { partner: NonNullable<ShipmentView["partner"]>; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-muted/50 p-3 text-sm">
      <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-bold break-words">{partner.name}</p>
        <p className="break-words text-muted-foreground">{partner.address}</p>
        {children}
      </div>
      {partner.phone ? <CallLink phone={partner.phone} name={partner.name} /> : null}
    </div>
  );
}

export function CallLink({ phone, name }: { phone: string; name: string }) {
  return (
    <a
      href={`tel:${phone}`}
      aria-label={`Appeler ${name}`}
      className="grid size-11 shrink-0 place-items-center rounded-full border border-border text-primary hover:bg-muted"
    >
      <Phone aria-hidden className="size-4" />
    </a>
  );
}

/** Transport rendu, ou encore à rendre par la boutique. */
export function RefundNotice({ shipment }: { shipment: ShipmentView }) {
  const { refundDueCents, refundedCents, role } = shipment;
  const currency = shipment.currency ?? "USD";
  if (refundDueCents > 0) {
    return (
      <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
        {role === "BUYER"
          ? `Remboursement du transport en attente : la boutique doit d’abord rendre ${formatMoney(refundDueCents, currency)}. Vous serez remboursé automatiquement.`
          : `Transport à rembourser au client : ${formatMoney(refundDueCents, currency)}. Il sera rendu dès que le portefeuille de la boutique couvre cette somme.`}
      </p>
    );
  }
  if (refundedCents > 0) {
    return (
      <p role="status" className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-xs">
        Transport remboursé : {formatMoney(refundedCents, currency)}
        {role === "BUYER" ? " sur votre portefeuille." : " au client."}
      </p>
    );
  }
  return null;
}
