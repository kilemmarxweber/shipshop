"use client";

import { useBackLevel } from "@/components/back-nav-context";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Field, controlClass, dialogClass } from "@/components/admin-transport/shared";
import { ShipButton } from "@/components/ship-button";
import { ParcelLabelDialog, type ParcelLabelOrder } from "@/components/seller/parcel-label-dialog";
import { PartnerActions } from "@/components/shipments/partner-actions";
import { PartnerPlace, QuoteDetails, RefundNotice, ShipmentHistory, ShipmentSteps } from "@/components/shipments/parts";
import { ProblemForm } from "@/components/shipments/problem-form";
import { useShipment } from "@/components/shipments/use-shipment";
import { WeighForm } from "@/components/shipments/weigh-form";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { askConfirm } from "@/lib/confirm";
import type { ShipmentDetail } from "@/lib/shipments/client";
import {
  articleText,
  OWN_PURCHASE,
  SHIPMENT_STATUS_LABEL,
  shipmentArticles,
  shipmentParcels,
} from "@/lib/shipments/rules";
import { formatMoney } from "@/lib/utils";

type Panel = "weigh" | "late" | "problem" | "refund" | null;

/** Une expédition, côté boutique et équipe : l'action attendue d'abord. */
export function ShipmentDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { shipment, failed, busy, error, setError, load, run: send } = useShipment(id, onChanged);
  const [panel, setPanel] = useState<Panel>(null);
  useBackLevel(panel !== null, () => setPanel(null), { busy });
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [labelOrder, setLabelOrder] = useState<ParcelLabelOrder | null>(null);

  function show(next: Panel) {
    setPanel(next);
    setNote("");
    setError(null);
  }

  async function run(body: object, done: string) {
    if (!(await send(body, done))) return;
    setPanel(null);
    setNote("");
  }

  function content(current: ShipmentDetail) {
    const { status, recipient, quote } = current;
    const can = (action: ShipmentDetail["actions"][number]) => current.actions.includes(action);
    // Peser est l'étape attendue ; sinon, c'est une correction demandée.
    const weighing = can("quote") && (status === "TO_WEIGH" || status === "DECLINED" || panel === "weigh");
    const noteField = (label: string, required: boolean) => (
      <Field label={label}>
        <Textarea
          value={note}
          maxLength={300}
          required={required}
          onChange={(event) => setNote(event.target.value)}
          className="min-h-20 rounded-xl"
        />
      </Field>
    );
    return (
      <div className="min-w-0 space-y-4">
        <ShipmentSteps status={status} />
        <RefundNotice shipment={current} />
        {current.role === "SHOP" && current.freeRun && status !== "RECEIVED" && status !== "CANCELLED" ? (
          <p className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-sm">
            Colis à renvoyer : il remplace un colis perdu ou abîmé. Ne demande rien au client ;{" "}
            {current.partner ? `${current.partner.name} refait la course à ses frais` : "vois le départ avec l’équipe Kwetu Shop"}.
          </p>
        ) : null}
        {current.role === "SHOP" && current.issue ? (
          <div className="space-y-1 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
            <p className="break-words">Le client signale un problème. {current.issue.note}</p>
            <p>
              Tu n’es pas payé tant que ce n’est pas réglé. Vérifie que le colis est resté au point de retrait, puis
              envoie un remplacement ou annule la commande de l’article (le transport n’est pas rendu).
            </p>
          </div>
        ) : null}
        {current.role === "SHOP" && current.codeChecked ? (
          <p className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-sm">
            Code du client vérifié au retrait : il reste à confirmer la réception.
          </p>
        ) : null}

        <div className="space-y-1 rounded-xl border border-border p-3 text-sm">
          {shipmentArticles(current.orders).map((line) => (
            <p key={line.id} className="break-words">
              {articleText(line)}
            </p>
          ))}
          {current.role !== "BUYER" && status !== "RECEIVED" && status !== "CANCELLED"
            ? shipmentParcels(current.orders).map((parcel) => (
                <button
                  key={parcel.orderId}
                  type="button"
                  onClick={() => setLabelOrder({ id: parcel.orderId, productTitle: parcel.contents })}
                  className="block cursor-pointer text-left text-xs font-bold text-primary underline"
                >
                  {parcel.label}
                </button>
              ))
            : null}
          <ParcelLabelDialog
            order={labelOrder}
            onClose={() => {
              setLabelOrder(null);
              void load();
            }}
          />
          {recipient ? (
            <p className="pt-1 text-xs break-words text-muted-foreground">
              À écrire sur le colis : {[recipient.name, recipient.phone, recipient.address].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>

        {quote && !weighing ? (
          <div className="space-y-2 rounded-xl bg-muted/50 p-3">
            <QuoteDetails quote={quote} />
            {current.paidCents > 0 ? (
              <p className="text-xs font-semibold text-trust">
                {formatMoney(current.paidCents, quote.currency)} payés par le client et versés sur le portefeuille de la
                boutique
              </p>
            ) : null}
          </div>
        ) : null}
        {current.carrierReference ? (
          <p className="text-sm break-all">Référence du transporteur : {current.carrierReference}</p>
        ) : null}
        {current.partner && status !== "RECEIVED" && status !== "CANCELLED" ? (
          <PartnerPlace partner={current.partner}>
            <p className="text-xs text-muted-foreground">Reçoit le colis à {current.to}</p>
          </PartnerPlace>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
            {error}
          </p>
        ) : null}

        {current.role === "BUYER" ? (
          <>
            <p className="text-sm">{OWN_PURCHASE}</p>
            {current.orders[0] ? <ShipButton label="Voir ma commande" href={`/orders/${current.orders[0].id}`} /> : null}
          </>
        ) : weighing ? (
          <>
            {status === "DECLINED" ? (
              <p className="text-sm">
                Le client a refusé {quote ? formatMoney(quote.dueCents, quote.currency) : "le prix"}. Propose un autre
                transport, ou annule la commande depuis « Commandes ».
              </p>
            ) : null}
            <WeighForm
              key={`${status}-${quote?.id ?? "new"}`}
              shipment={current}
              busy={busy}
              onSubmit={(body) => void run(body, "Prix envoyé au client")}
            />
            {panel === "weigh" ? (
              <ShipButton label="Retour" variant="ghost" disabled={busy} onClick={() => show(null)} />
            ) : null}
          </>
        ) : panel === "late" || panel === "problem" ? (
          <ProblemForm
            key={panel}
            late={panel === "late"}
            busy={busy}
            onSubmit={(body, done) => void run(body, done)}
            onBack={() => show(null)}
          />
        ) : panel === "refund" ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run({ action: "refund", note }, "Décision enregistrée");
            }}
          >
            <p className="text-sm">
              Le transport ({formatMoney(current.paidCents, quote?.currency ?? "USD")}) sera repris à la boutique et rendu
              au client. Cette décision ne peut pas être annulée.
            </p>
            {noteField("Motif (gardé dans le journal)", true)}
            <ShipButton
              type="submit"
              label="Rembourser le transport"
              variant="danger"
              busy={busy}
              disabled={note.trim().length < 5}
            />
            <ShipButton label="Retour" variant="ghost" disabled={busy} onClick={() => show(null)} />
          </form>
        ) : (
          <div className="space-y-2">
            {can("hand_over") ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run({ action: "hand_over", reference, note }, "Colis en route : le client est prévenu");
                }}
              >
                <Field label="Référence ou numéro de reçu du transporteur (facultatif)" hint="Le client la verra pour retirer le colis.">
                  <input
                    value={reference}
                    maxLength={80}
                    autoComplete="off"
                    onChange={(event) => setReference(event.target.value)}
                    className={controlClass}
                  />
                </Field>
                {noteField("Message au client (facultatif)", false)}
                <p className="text-xs text-muted-foreground">
                  Après le départ, le client ne peut plus annuler et le transport n’est plus remboursé.
                </p>
                <ShipButton type="submit" label="Colis remis au transporteur" variant="green" busy={busy} />
              </form>
            ) : null}
            {can("arrive") ? (
              <ShipButton
                label={`Le colis est arrivé à ${current.to}`}
                variant="green"
                busy={busy}
                onClick={() => void run({ action: "arrive" }, "Arrivée signalée au client")}
              />
            ) : null}
            {status === "QUOTED" ? (
              <p className="text-sm text-muted-foreground">
                Le client doit accepter et payer ce prix. Tu seras prévenu, et l’argent sera sur ton portefeuille.
              </p>
            ) : null}
            <PartnerActions
              key={`${status}-${current.partner?.id ?? ""}`}
              shipment={current}
              busy={busy}
              run={(body, done) => void run(body, done)}
              onChanged={() => {
                void load();
                onChanged?.();
              }}
            />
            {["ARRIVED", "AT_PARTNER", "TO_DELIVER", "DELIVERING"].includes(status) ? (
              <p className="text-sm text-muted-foreground">
                Le client confirme la réception dans Kwetu Shop : tu es alors payé pour les articles.
              </p>
            ) : null}
            {can("quote") ? (
              <ShipButton
                label={status === "READY" ? "Le transport coûte plus cher" : "Corriger le poids ou le prix"}
                variant="ghost"
                disabled={busy}
                onClick={() => show("weigh")}
              />
            ) : null}
            {can("withdraw") ? (
              <ShipButton
                label="Retirer ce prix"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void askConfirm({ title: "Retirer ce prix ?", confirmLabel: "Retirer" }).then((sure) => {
                    if (sure) void run({ action: "withdraw" }, "Prix retiré");
                  })
                }
              />
            ) : null}
            {can("problem") ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <ShipButton label="Signaler un retard" variant="ghost" disabled={busy} onClick={() => show("late")} />
                <ShipButton label="Signaler un problème" variant="ghost" disabled={busy} onClick={() => show("problem")} />
              </div>
            ) : null}
            {can("refund") ? (
              <ShipButton
                label="Rembourser le transport (équipe)"
                variant="ghost"
                disabled={busy}
                onClick={() => show("refund")}
              />
            ) : null}
          </div>
        )}

        <ShipmentHistory events={current.events} />
      </div>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={dialogClass}>
        <DialogHeader>
          <DialogTitle>{shipment ? SHIPMENT_STATUS_LABEL[shipment.status] : "Expédition"}</DialogTitle>
          <DialogDescription>
            {shipment ? `${shipment.from} → ${shipment.to} · ${shipment.shop.name}` : (failed ?? "Chargement…")}
          </DialogDescription>
        </DialogHeader>
        {shipment ? (
          content(shipment)
        ) : failed ? (
          <ShipButton label="Fermer" variant="ghost" onClick={onClose} />
        ) : (
          <div role="status" aria-label="Chargement" className="flex justify-center py-8">
            <Loader2 className="size-7 animate-spin text-primary" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
