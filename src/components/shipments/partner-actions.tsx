"use client";

import { Bike } from "lucide-react";
import { useState } from "react";
import { controlClass, Field } from "@/components/admin-transport/shared";
import { ShipButton } from "@/components/ship-button";
import { ParcelBack } from "@/components/shipments/parcel-back";
import { PickupCheck } from "@/components/shipments/pickup-check";
import { CallLink } from "@/components/shipments/parts";
import type { ShipmentDetail } from "@/lib/shipments/client";
import type { CourierOption } from "@/lib/shipments/rules";
import { cn, formatMoney } from "@/lib/utils";

type Run = (body: object, done: string) => void;

const load = (courier: CourierOption) =>
  courier.activeOrders === 0
    ? "Libre"
    : `${courier.activeOrders} course${courier.activeOrders > 1 ? "s" : ""} en cours`;

/** Derniers kilomètres : ce que fait le partenaire de destination (ou l'équipe à sa place). */
export function PartnerActions({
  shipment,
  busy,
  run,
  onChanged,
}: {
  shipment: ShipmentDetail;
  busy: boolean;
  run: Run;
  onChanged: () => void;
}) {
  const { partner, delivery, status, couriers, partners } = shipment;
  const can = (action: ShipmentDetail["actions"][number]) => shipment.actions.includes(action);
  const [picked, setPicked] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [choice, setChoice] = useState(partner?.id ?? "");
  const courierId = picked ?? couriers[0]?.id ?? null;
  const picking = can("assign_courier") && (status === "TO_DELIVER" || changing);

  return (
    <>
      {can("partner_receive") ? (
        <div className="space-y-2">
          <ShipButton
            label={`J’ai reçu le colis à ${shipment.to}`}
            variant="green"
            busy={busy}
            onClick={() => run({ action: "partner_receive" }, "Colis reçu : le client est prévenu")}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Seulement quand le colis est entre vos mains : le client pourra venir le chercher, ou payer une livraison.
          </p>
        </div>
      ) : null}

      {shipment.freeRun && shipment.role === "PARTNER" && !["RECEIVED", "CANCELLED"].includes(shipment.status) ? (
        <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          Course à refaire sans frais : ce colis remplace celui qui a été perdu ou abîmé.
        </p>
      ) : null}

      {can("check_code") ? (
        <PickupCheck shipment={shipment} busy={busy} run={run} />
      ) : shipment.issue && shipment.role !== "SHOP" ? (
        <p className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm break-words">
          Le client signale un problème. {shipment.issue.note}
        </p>
      ) : null}

      {picking ? (
        <section aria-label="Choisir un livreur" className="space-y-2">
          <h3 className="text-sm font-bold">Choisir un livreur</h3>
          {couriers.length === 0 ? (
            <p className="rounded-xl border border-border px-3 py-3 text-sm text-muted-foreground">
              Aucun livreur disponible à {shipment.to}. Un livreur doit être actif et dans la ville pour être proposé.
            </p>
          ) : (
            <div role="radiogroup" aria-label="Livreurs disponibles" className="space-y-2">
              {couriers.map((courier, index) => (
                <button
                  key={courier.id}
                  type="button"
                  role="radio"
                  aria-checked={courier.id === courierId}
                  onClick={() => setPicked(courier.id)}
                  className={cn(
                    "flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 py-2 text-left",
                    courier.id === courierId ? "border-primary ring-1 ring-primary" : "border-border",
                  )}
                >
                  <Bike aria-hidden className="size-5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold break-words">
                      {courier.name}
                      {index === 0 && couriers.length > 1 ? (
                        <span className="font-semibold text-trust"> · conseillé</span>
                      ) : null}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {load(courier)} · livré dans environ {courier.etaMinutes} min
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {courierId ? (
            <ShipButton
              label={status === "DELIVERING" ? "Confier à ce livreur" : "Affecter ce livreur"}
              variant="green"
              busy={busy}
              onClick={() => run({ action: "assign_courier", courierId }, "Livreur affecté : il est prévenu")}
            />
          ) : null}
        </section>
      ) : null}

      {delivery.courier && status === "DELIVERING" ? (
        <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-3 text-sm">
          <Bike aria-hidden className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="font-bold break-words">{delivery.courier.name}</p>
            <p className="text-muted-foreground">{delivery.courier.stageLabel}</p>
          </div>
          {delivery.courier.phone ? <CallLink phone={delivery.courier.phone} name={delivery.courier.name} /> : null}
        </div>
      ) : null}
      {shipment.comingBack && shipment.role !== "SHOP" ? (
        <ParcelBack
          back={shipment.comingBack}
          courier={delivery.courier?.name ?? "Le livreur"}
          disabled={busy}
          onChanged={onChanged}
        />
      ) : null}
      {can("assign_courier") && status === "DELIVERING" ? (
        <ShipButton
          label={changing ? "Garder ce livreur" : "Changer de livreur"}
          variant="ghost"
          disabled={busy}
          onClick={() => setChanging(!changing)}
        />
      ) : null}

      {can("cancel_delivery") ? (
        cancelling ? (
          <div className="space-y-2 rounded-xl border border-border p-3">
            <p className="text-sm">
              {formatMoney(delivery.paidCents, delivery.currency)} sont rendus au client, qui vient alors chercher son
              colis.
              {delivery.paidOut
                ? " Cette somme a été versée à la société du livreur quand il a pris le colis : elle est reprise sur son portefeuille."
                : null}
            </p>
            <ShipButton
              label="Annuler et rembourser la livraison"
              variant="danger"
              busy={busy}
              onClick={() => run({ action: "cancel_delivery" }, "Livraison annulée : le client est remboursé")}
            />
            <ShipButton label="Retour" variant="ghost" disabled={busy} onClick={() => setCancelling(false)} />
          </div>
        ) : (
          <ShipButton
            label="Livraison impossible"
            variant="ghost"
            disabled={busy}
            onClick={() => setCancelling(true)}
          />
        )
      ) : null}

      {can("set_partner") ? (
        <form
          className="space-y-2 rounded-xl border border-border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            run({ action: "set_partner", partnerId: choice || null }, "Partenaire enregistré");
          }}
        >
          <Field
            label={`Partenaire à ${shipment.to} (équipe)`}
            hint={
              partners.length === 0
                ? "Aucun partenaire dans cette ville : ajoutez-en un dans l’administration, « Entre villes »."
                : undefined
            }
          >
            <select className={controlClass} value={choice} onChange={(event) => setChoice(event.target.value)}>
              <option value="">Aucun : retrait chez le transporteur</option>
              {partners.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} · {row.address}
                </option>
              ))}
            </select>
          </Field>
          {choice !== (partner?.id ?? "") ? (
            <ShipButton type="submit" label="Enregistrer le partenaire" variant="ghost" busy={busy} />
          ) : null}
        </form>
      ) : null}
    </>
  );
}
