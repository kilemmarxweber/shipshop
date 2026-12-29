"use client";

import { useBackLevel, useLeaveGuard } from "@/components/back-nav-context";
import { Bike, QrCode } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { InsufficientFundsSheet } from "@/components/insufficient-funds-sheet";
import { ShipButton } from "@/components/ship-button";
import {
  CallLink,
  MODE_ICON,
  PartnerPlace,
  QuoteDetails,
  RefundNotice,
  ShipmentHistory,
  ShipmentSteps,
} from "@/components/shipments/parts";
import { PickupIssueForm } from "@/components/shipments/pickup-issue-form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { shipmentAction, type OrderShipment } from "@/lib/shipments/client";
import { OPEN_SHIPMENTS, SHIPMENT_BUYER_LABEL, SHIPMENT_STATUS_LABEL, type ShipmentView } from "@/lib/shipments/rules";
import { fetchJson } from "@/lib/fetch-json";
import { qrImageUrl } from "@/lib/handover";
import { formatMoney } from "@/lib/utils";

type Step = "main" | "decline" | "receive" | "delivery" | "cancel" | "issue";

/** Colis envoyé vers une autre ville, sur la page de la commande. */
export function ShipmentCard({ shipment, onChanged }: { shipment: OrderShipment; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("main");
  useBackLevel(step !== "main", () => setStep("main"), { busy });
  useLeaveGuard({ busy });
  const [note, setNote] = useState("");
  /** Solde insuffisant : de quoi recharger, puis refaire le même paiement. */
  const [funds, setFunds] = useState<{ needed: number; balance: number; currency: string; retry: () => void } | null>(null);
  const { quote, role, status, partner, delivery, offer } = shipment;
  const buyer = role === "BUYER";
  const can = (action: ShipmentView["actions"][number]) => shipment.actions.includes(action);
  const open = OPEN_SHIPMENTS.includes(status);
  const closed = status === "RECEIVED" || status === "CANCELLED";
  const { codeChecked, issue, pickupCode } = shipment;
  // Au point de retrait, le code se vérifie avant la confirmation ; un problème la met en attente.
  const notYet = Boolean(issue) || (status === "AT_PARTNER" && Boolean(pickupCode) && !codeChecked);

  // Prix proposé, départ, arrivée : la page suit sans être rechargée.
  const refresh = useEffectEvent(() => {
    if (document.visibilityState === "visible" && !busy) onChanged();
  });
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [open]);

  async function run(body: object, done: string, currency = "USD", cents?: number) {
    setBusy(true);
    setError(null);
    const pin = cents ? { title: "Payer le transport", amounts: [{ currency, cents }] } : undefined;
    const answer = await shipmentAction(shipment.id, body, pin);
    setBusy(false);
    if (answer.funds) {
      setFunds({ ...answer.funds, currency, retry: () => void run(body, done, currency, cents) });
      return;
    }
    if (answer.error) {
      setError(answer.error);
      onChanged();
      return;
    }
    setStep("main");
    setNote("");
    toast.success(done);
    onChanged();
  }

  const accept = () =>
    quote &&
    run(
      { action: "accept", quoteId: quote.id, dueCents: quote.dueCents },
      "Transport payé : la boutique peut expédier",
      quote.currency,
      quote.dueCents,
    );

  const Icon = MODE_ICON[quote?.mode ?? shipment.preferredMode];
  return (
    <section
      aria-label="Envoi du colis"
      className="mt-4 space-y-4 rounded-2xl border border-border bg-surface p-4"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Icon aria-hidden className="size-5" />
        </span>
        <div className="min-w-0" role="status">
          <h2 className="font-heading text-base leading-snug font-bold">
            {buyer ? SHIPMENT_BUYER_LABEL[status] : SHIPMENT_STATUS_LABEL[status]}
          </h2>
          <p className="text-xs text-muted-foreground">
            {shipment.from} → {shipment.to}
            {shipment.orders.length > 1 ? ` · ${shipment.orders.length} articles ensemble` : ""}
          </p>
        </div>
      </div>

      <ShipmentSteps status={status} />
      <RefundNotice shipment={shipment} />

      {shipment.group ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {shipment.group.leadShop
            ? `Envoi groupé : ce colis voyage avec celui de ${shipment.group.leadShop}, qui gère le transport.${buyer ? "" : " Préparez son étiquette depuis vos commandes : le livreur la scanne en venant le chercher."}`
            : `Envoi groupé avec ${shipment.group.members
                .map((member) => (member.received ? member.shop : `${member.shop} (colis attendu)`))
                .join(", ")}.`}
        </p>
      ) : null}
      {!buyer && shipment.group?.members.some((member) => !member.received) ? <ParcelArrival onDone={onChanged} /> : null}

      {status === "TO_WEIGH" && buyer ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Vous recevrez une notification avec le poids et le prix exact du transport. Rien n’est débité sans votre
          accord.
        </p>
      ) : null}

      {quote && quote.status !== "REFUNDED" && quote.status !== "REFUND_DUE" ? (
        <div className="space-y-3 rounded-xl bg-muted/50 p-3">
          <QuoteDetails quote={quote} />
          {shipment.paidCents > 0 && quote.status === "ACCEPTED" ? (
            <p className="text-xs font-semibold text-trust">
              Transport payé : {formatMoney(shipment.paidCents, quote.currency)}
            </p>
          ) : null}
        </div>
      ) : null}

      {shipment.carrierReference && (!partner || status === "IN_TRANSIT") ? (
        <p className="text-sm">
          Référence du transporteur : <strong className="break-all">{shipment.carrierReference}</strong>
        </p>
      ) : null}

      {status === "ARRIVED" && buyer ? (
        <p className="text-sm leading-relaxed">
          {partner
            ? `${partner.name} va recevoir votre colis. Vous serez prévenu dès que vous pourrez le retirer.`
            : `Récupérez le colis à ${shipment.to} auprès du transporteur${
                shipment.carrierReference ? ", avec cette référence" : ""
              }.`}
        </p>
      ) : null}

      {partner && (status === "AT_PARTNER" || !buyer) && status !== "RECEIVED" && status !== "CANCELLED" ? (
        <PartnerPlace partner={partner}>
          {buyer ? <p className="text-xs">Ayez votre téléphone avec vous : vous confirmez la réception sur place.</p> : null}
        </PartnerPlace>
      ) : null}

      {shipment.freeRun && buyer && !closed ? (
        <p className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-sm">
          Nouvel envoi offert : il remplace votre colis perdu ou abîmé. Vous n’avez rien à payer, ni l’article ni le transport.
        </p>
      ) : null}
      {issue && !closed ? (
        <div className="space-y-1 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="break-words">
            {buyer ? "Problème signalé. " : "Le client signale un problème. "}
            {issue.note}
          </p>
          <p>
            {buyer
              ? "Le colis reste au point de retrait et la boutique n’est pas payée. Confirmez la réception seulement quand c’est réglé."
              : "La boutique n’est pas payée. Vérifiez que le colis est resté au point de retrait, puis envoyez un remplacement ou annulez la commande de l’article (le transport n’est pas rendu)."}
          </p>
        </div>
      ) : null}
      {codeChecked && buyer ? (
        <p className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-sm">
          Code vérifié par le partenaire. Ouvrez votre colis, puis confirmez la réception ou signalez un problème.
        </p>
      ) : null}
      {pickupCode && !codeChecked ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-trust/30 bg-card p-4 text-center">
          <p className="text-sm font-bold">Code de remise</p>
          <p className="text-xs text-muted-foreground">Montrez-le au point de retrait pour recevoir votre colis.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qrImageUrl(pickupCode.qrPayload, 200)}
            alt="QR de remise du colis"
            width={200}
            height={200}
            className="rounded-xl bg-white p-2"
          />
          <p className="font-mono text-2xl font-extrabold tracking-[0.2em] break-all">{pickupCode.code}</p>
          <p className="text-xs text-muted-foreground">Montrez ce code seulement en face à face.</p>
        </div>
      ) : null}

      {delivery.paidCents > 0 && status === "TO_DELIVER" ? (
        <p className="text-sm leading-relaxed">
          Livraison à domicile payée : {formatMoney(delivery.paidCents, delivery.currency)}.{" "}
          {buyer ? `${partner?.name ?? "Le partenaire"} choisit un livreur, vous serez prévenu.` : ""}
        </p>
      ) : null}

      {delivery.courier && status === "DELIVERING" ? (
        <div className="space-y-3 rounded-xl bg-muted/50 p-3">
          <div className="flex items-center gap-3 text-sm">
            <Bike aria-hidden className="size-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="font-bold break-words">{delivery.courier.name}</p>
              <p className="text-muted-foreground">{delivery.courier.stageLabel}</p>
            </div>
            {delivery.courier.phone ? <CallLink phone={delivery.courier.phone} name={delivery.courier.name} /> : null}
          </div>
          {buyer && delivery.courier.stage !== "DELIVERED" ? (
            <ShipButton
              label="Montrer le QR au livreur"
              icon={QrCode}
              variant="ghost"
              href={`/orders/ticket/${shipment.handoverId}`}
            />
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      {can("accept") && quote ? (
        step === "decline" ? (
          <div className="space-y-2">
            <Textarea
              value={note}
              maxLength={300}
              onChange={(event) => setNote(event.target.value)}
              aria-label="Pourquoi refuser (facultatif)"
              placeholder="Pourquoi ? Facultatif, la boutique le verra."
              className="min-h-20 rounded-xl"
            />
            <ShipButton
              label="Refuser ce prix"
              variant="danger"
              busy={busy}
              onClick={() => void run({ action: "decline", quoteId: quote.id, note }, "Prix refusé : la boutique est prévenue")}
            />
            <ShipButton label="Revenir au prix" variant="ghost" disabled={busy} onClick={() => setStep("main")} />
          </div>
        ) : (
          <div className="space-y-2">
            <ShipButton
              label={`Accepter et payer ${formatMoney(quote.dueCents, quote.currency)}`}
              variant="green"
              busy={busy}
              onClick={() => void accept()}
            />
            <ShipButton label="Refuser ce prix" variant="ghost" disabled={busy} onClick={() => setStep("decline")} />
            <p className="text-xs leading-relaxed text-muted-foreground">
              La somme est versée à la boutique, qui paie le transporteur. Si l’envoi est annulé avant le départ du
              colis, elle vous est rendue en entier.
            </p>
          </div>
        )
      ) : null}

      {can("cancel_delivery") && buyer && step === "cancel" ? (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="text-sm">
            {formatMoney(delivery.paidCents, delivery.currency)} reviennent sur votre portefeuille. Vous retirez alors le
            colis{partner ? ` chez ${partner.name}, ${partner.address}` : ""}.
          </p>
          <ShipButton
            label="Annuler la livraison"
            variant="danger"
            busy={busy}
            onClick={() => void run({ action: "cancel_delivery" }, "Livraison annulée et remboursée")}
          />
          <ShipButton label="Garder la livraison" variant="ghost" disabled={busy} onClick={() => setStep("main")} />
        </div>
      ) : null}

      {can("request_delivery") && offer && step === "delivery" ? (
        <div className="space-y-2 rounded-xl border border-primary/35 bg-primary/10 p-3">
          <p className="text-sm break-words">
            Livraison à : <strong>{delivery.address ?? offer.commune}</strong>
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Tarif {offer.commune}. La somme est gardée par Kwetu Shop et versée au livreur quand vous avez le colis.
            {offer.covers.length ? ` Ce prix couvre aussi le colis de ${offer.covers.join(", ")}.` : ""}
            {offer.later.length
              ? ` Le colis de ${offer.later.join(", ")} arrive encore : attendez-le pour ne payer qu'une livraison.`
              : ""}
          </p>
          <ShipButton
            label={`Payer ${formatMoney(offer.cents, offer.currency)}`}
            variant="green"
            busy={busy}
            onClick={() =>
              void run(
                { action: "request_delivery", cents: offer.cents, currency: offer.currency },
                "Livraison payée : un livreur va être choisi",
                offer.currency,
                offer.cents,
              )
            }
          />
          <ShipButton label="Je viens le chercher" variant="ghost" disabled={busy} onClick={() => setStep("main")} />
        </div>
      ) : can("request_delivery") && offer && step === "main" ? (
        <ShipButton
          label={`Me faire livrer · ${formatMoney(offer.cents, offer.currency)}`}
          icon={Bike}
          onClick={() => setStep("delivery")}
        />
      ) : null}

      {can("receive") && (step === "main" || step === "receive" || step === "decline") ? (
        step === "receive" ? (
          <div className="space-y-2 rounded-xl border border-trust/40 bg-trust/10 p-3">
            <p className="text-sm">
              Confirmez seulement si vous avez le colis en main et qu’il est en bon état : la boutique sera payée et la
              commande terminée.
            </p>
            <ShipButton
              label="Oui, j’ai le colis"
              variant="green"
              busy={busy}
              onClick={() => void run({ action: "receive" }, "Réception confirmée, merci !")}
            />
            <ShipButton label="Pas encore" variant="ghost" disabled={busy} onClick={() => setStep("main")} />
          </div>
        ) : (
          <ShipButton label="J’ai reçu mon colis" variant={notYet ? "ghost" : "green"} onClick={() => setStep("receive")} />
        )
      ) : null}

      {can("report_issue") ? (
        step === "issue" ? (
          <PickupIssueForm busy={busy} onSend={(body) => void run(body, "Signalement envoyé")} onCancel={() => setStep("main")} />
        ) : step === "main" ? (
          <ShipButton label="Signaler un problème" variant="ghost" onClick={() => setStep("issue")} />
        ) : null
      ) : null}

      {can("cancel_delivery") && buyer && step === "main" ? (
        <ShipButton label="Annuler la livraison à domicile" variant="ghost" onClick={() => setStep("cancel")} />
      ) : null}

      {buyer ? null : (
        <ShipButton label="Gérer l’expédition" variant="ghost" href={`/shops/shipments?id=${shipment.id}`} />
      )}

      <ShipmentHistory events={shipment.events} />

      <InsufficientFundsSheet
        open={funds !== null}
        onOpenChange={(next) => !next && setFunds(null)}
        neededCents={funds?.needed ?? 0}
        balanceCents={funds?.balance ?? 0}
        currency={funds?.currency}
        onFunded={() => {
          const retry = funds?.retry;
          setFunds(null);
          retry?.();
        }}
      />
    </section>
  );
}

/** Le livreur apporte le colis d'une autre boutique : on le retrouve par le code de son étiquette. */
function ParcelArrival({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    const { res, data } = await fetchJson<{ received?: { from: string }; error?: string }>("/api/shops/collect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: code }),
    });
    setBusy(false);
    if (!res.ok || !data?.received) return void toast.error(data?.error ?? "Enregistrement impossible");
    toast.success(`Colis de ${data.received.from} reçu`);
    setCode("");
    onDone();
  }

  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Input
        value={code}
        onChange={(event) => setCode(event.target.value)}
        placeholder="SS-XXXX-XXXX"
        aria-label="Code de l’étiquette du colis reçu"
        autoCapitalize="characters"
      />
      <ShipButton type="submit" label="Colis reçu" busy={busy} disabled={!code.trim()} className="w-auto shrink-0" />
    </form>
  );
}
