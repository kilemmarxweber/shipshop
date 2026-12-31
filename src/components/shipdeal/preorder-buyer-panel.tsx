"use client";

/**
 * ShipDeal 2.0 — suivi acheteur d'une précommande payée : étapes, délai,
 * choix retrait / livraison quand le colis est prêt, frais de livraison,
 * demande d'annulation.
 */
import { askConfirm } from "@/lib/confirm";
import { useLeaveGuard } from "@/components/back-nav-context";
import type { PinContext } from "@/lib/wallet-pin/prompt";
import {
  EMPTY_ADDRESS,
  KinshasaAddressForm,
  type AddressState,
} from "@/components/kinshasa-address-form";
import { PhoneField } from "@/components/phone-field";
import {
  BEFORE_HANDOVER_STAGES,
  PreorderStageBadge,
  PreorderStepper,
  WAITING_STAGES,
  formatDay,
  postPreorder,
} from "@/components/shipdeal/preorder-ui";
import { Button } from "@/components/ui/button";
import { isValidContactPhone } from "@/lib/phone";
import { trustWords, type ShopKind } from "@/lib/business/shop-words";
import { cn, formatMoney } from "@/lib/utils";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

export type PreorderFulfillment = {
  id: string;
  type: "PICKUP" | "DELIVERY";
  status: string;
  feeCents: number | null;
  currency: string;
  quotedAt: string | null;
  orderId: string | null;
  createdAt: string;
};

export type BuyerPreorderDeal = {
  id: string;
  shop?: { businessType?: ShopKind | null } | null;
  stage: string | null;
  quantity: number;
  allocatedQty: number;
  currency: string;
  estimatedReadyAt: string | null;
  delayedAt: string | null;
  delayReason: string | null;
  readyAt: string | null;
  cancelReason: string | null;
  refundedCents: number;
  orderId: string | null;
  /** Prix déjà versé à la boutique vérifiée pour préparer la commande */
  sellerAdvanced?: boolean;
  /** Annulée, remboursement en attente que la boutique rende l'avance */
  refundDueAt?: string | null;
  refundDueDeadline?: string | null;
  fulfillments: PreorderFulfillment[];
};

export function PreorderBuyerPanel<T extends BuyerPreorderDeal>({
  deal,
  onDeal,
}: {
  deal: T;
  onDeal: (deal: T) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  useLeaveGuard({ busy: busy !== null });
  const [mode, setMode] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState<AddressState>(EMPTY_ADDRESS);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const stage = deal.stage ?? "SUPPLY_PENDING";
  const currency = deal.currency;
  const quoted = deal.fulfillments.find(
    (row) => row.type === "DELIVERY" && row.status === "QUOTED",
  );
  const orderId =
    deal.orderId ?? deal.fulfillments.find((row) => row.orderId)?.orderId ?? null;
  const eta = formatDay(deal.estimatedReadyAt);

  async function run(
    action: string,
    body: Record<string, unknown>,
    success: string,
    pin?: PinContext,
  ): Promise<{ orderId?: string | null } | null> {
    setBusy(action);
    const result = await postPreorder<{ deal: T; orderId?: string | null }>(
      `/api/shipdeals/${deal.id}/preorder`,
      { action, ...body },
      pin,
    );
    setBusy(null);
    if (!result.ok) {
      if (result.code === "INSUFFICIENT_FUNDS") {
        toast.error("Solde insuffisant", {
          description: "Rechargez votre portefeuille pour payer la livraison.",
          action: { label: "Portefeuille", onClick: () => router.push("/wallet") },
        });
      } else {
        toast.error(result.error);
      }
      return null;
    }
    onDeal(result.data.deal);
    toast.success(success);
    return result.data;
  }

  function checkPhone() {
    if (!isValidContactPhone(phone.trim())) {
      toast.error("Téléphone de contact invalide");
      return false;
    }
    return true;
  }

  async function choose() {
    if (!checkPhone()) return;
    if (mode === "PICKUP") {
      const data = await run(
        "pickup",
        { contactPhone: phone.trim() },
        "Retrait confirmé : votre QR de remise est prêt",
      );
      if (data?.orderId) router.push(`/orders/${data.orderId}`);
      return;
    }
    if (!address.city.trim() || !address.commune.trim()) {
      toast.error("Adresse de livraison incomplète");
      return;
    }
    await run(
      "delivery",
      {
        contactPhone: phone.trim(),
        address: {
          city: address.city.trim(),
          commune: address.commune.trim() || null,
          quartier: address.quartier.trim() || null,
          avenue: address.avenue.trim() || null,
          parcelle: address.parcelle.trim() || null,
          lat: typeof address.lat === "number" ? address.lat : null,
          lng: typeof address.lng === "number" ? address.lng : null,
        },
      },
      "Demande de livraison envoyée au vendeur",
    );
  }

  async function acceptFee() {
    if (!quoted || quoted.feeCents === null) return;
    const data = await run(
      "accept_fee",
      { fulfillmentId: quoted.id, expectedFeeCents: quoted.feeCents },
      "Livraison payée",
      { title: "Payer la livraison", amounts: [{ currency, cents: quoted.feeCents }] },
    );
    if (data?.orderId) router.push(`/orders/${data.orderId}`);
  }

  async function requestCancel() {
    const reason = cancelReason.trim();
    if (reason.length < 3) {
      toast.error("Indiquez la raison de l’annulation");
      return;
    }
    const data = await run(
      "request_cancel",
      { reason },
      "Demande d’annulation envoyée au vendeur",
    );
    if (data) {
      setCancelOpen(false);
      setCancelReason("");
    }
  }

  const exit = ["CANCELLED", "UNAVAILABLE", "REFUNDED"].includes(stage);

  return (
    <section className="mt-6 space-y-4 rounded-2xl border border-zinc-200 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-zinc-900">Suivi de la précommande</p>
        <PreorderStageBadge stage={stage} />
      </div>

      {exit || stage === "CANCEL_REQUESTED" ? null : <PreorderStepper stage={stage} />}

      {WAITING_STAGES.includes(stage) ? (
        <div className="space-y-2 text-sm text-zinc-600">
          <p>
            {stage === "RECEIVED"
              ? "Toutes les unités sont arrivées. Le vendeur contrôle votre colis avant de le déclarer prêt."
              : stage === "PARTIALLY_RECEIVED"
                ? `${deal.allocatedQty} / ${deal.quantity} unités reçues pour vous. Le reste est en route.`
                : "Le vendeur approvisionne votre produit. Vous serez prévenu dès qu’il est prêt."}
          </p>
          {eta ? (
            <p>
              Disponibilité estimée : <span className="font-medium text-zinc-900">{eta}</span>
            </p>
          ) : null}
          {deal.delayedAt ? (
            <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
              Retard signalé{deal.delayReason ? ` : ${deal.delayReason}` : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {stage === "READY" ? (
        <div className="space-y-4">
          <p className="text-sm text-zinc-600">
            Votre colis est prêt. Choisissez le retrait au Business ou la livraison.
          </p>
          <div className="flex gap-2">
            {(["PICKUP", "DELIVERY"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={cn(
                  "flex-1 rounded-xl border px-3 py-2 text-sm font-medium",
                  mode === value
                    ? "border-[#FF6600] bg-[#FF6600]/10 text-[#FF6600]"
                    : "border-zinc-200 text-zinc-600",
                )}
              >
                {value === "PICKUP" ? "Retrait" : "Livraison"}
              </button>
            ))}
          </div>
          <PhoneField value={phone} onChange={setPhone} />
          {mode === "DELIVERY" ? (
            <>
              <KinshasaAddressForm value={address} onChange={setAddress} />
              <p className="text-xs text-zinc-500">
                Le vendeur vous indiquera les frais de livraison. Vous les validez
                avant de payer.
              </p>
            </>
          ) : null}
          <Button
            className="h-11 w-full bg-[#00C853] font-semibold text-black hover:bg-[#00b34a]"
            disabled={busy !== null}
            onClick={() => void choose()}
          >
            {busy === "pickup" || busy === "delivery"
              ? "Envoi…"
              : mode === "PICKUP"
                ? "Je viens le retirer"
                : "Demander la livraison"}
          </Button>
        </div>
      ) : null}

      {stage === "DELIVERY_REQUESTED" ? (
        <div className="space-y-3 text-sm text-zinc-600">
          <p>Demande de livraison envoyée. Le vendeur va vous indiquer les frais.</p>
          <Button
            variant="outline"
            className="w-full"
            disabled={busy !== null}
            onClick={() =>
              void askConfirm({ title: "Retirer la demande de livraison ?", confirmLabel: "Retirer" }).then((sure) => {
                if (sure) void run("withdraw_delivery", {}, "Demande de livraison retirée");
              })
            }
          >
            Retirer ma demande (choisir le retrait)
          </Button>
        </div>
      ) : null}

      {stage === "DELIVERY_FEE_PENDING" ? (
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between rounded-xl bg-zinc-50 p-3">
            <span className="text-zinc-600">Frais de livraison</span>
            <span className="text-lg font-bold text-zinc-900">
              {quoted?.feeCents !== null && quoted?.feeCents !== undefined
                ? formatMoney(quoted.feeCents, quoted.currency || currency)
                : "—"}
            </span>
          </div>
          <p className="text-xs text-zinc-500">
            Payés depuis votre portefeuille, séparément du produit.
          </p>
          <Button
            className="h-11 w-full bg-[#00C853] font-semibold text-black hover:bg-[#00b34a]"
            disabled={busy !== null || !quoted}
            onClick={() => void acceptFee()}
          >
            {busy === "accept_fee" ? "Paiement…" : "Accepter et payer la livraison"}
          </Button>
          <Button
            variant="outline"
            className="w-full"
            disabled={busy !== null}
            onClick={() =>
              void askConfirm({ title: "Refuser ces frais de livraison ?", confirmLabel: "Refuser" }).then((sure) => {
                if (sure) void run("withdraw_delivery", {}, "Livraison refusée : retrait possible");
              })
            }
          >
            Refuser (choisir le retrait)
          </Button>
        </div>
      ) : null}

      {stage === "FULFILLMENT_SELECTED" || stage === "COMPLETED" ? (
        <div className="space-y-3 text-sm text-zinc-600">
          <p>
            {stage === "COMPLETED"
              ? "Produit remis. Merci pour votre achat !"
              : "La remise est en cours. Présentez le QR de la commande au retrait ou au livreur."}
          </p>
          {orderId ? (
            <Link
              href={`/orders/${orderId}`}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-black px-4 text-sm font-semibold text-white"
            >
              Voir la commande
            </Link>
          ) : null}
        </div>
      ) : null}

      {stage === "CANCEL_REQUESTED" ? (
        <p className="rounded-xl bg-[#FF6600]/10 p-3 text-sm text-[#C24E00]">
          Demande d’annulation envoyée. Le vendeur doit l’accepter ou la refuser.
          {deal.cancelReason ? ` Motif : ${deal.cancelReason}` : ""}
        </p>
      ) : null}

      {exit ? (
        <p className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-600">
          {stage === "UNAVAILABLE"
            ? "Le produit n’a pas pu être approvisionné."
            : "Précommande annulée."}
          {deal.refundedCents > 0
            ? ` ${formatMoney(deal.refundedCents, currency)} remboursés sur votre portefeuille.`
            : stage === "REFUNDED"
              ? " Remboursement effectué sur votre portefeuille."
              : deal.refundDueAt
                ? ` Remboursement en attente : le Business doit d’abord rendre l’avance reçue${
                    deal.refundDueDeadline ? `, au plus tard le ${formatDay(deal.refundDueDeadline)}` : ""
                  }. Vous serez remboursé en entier, automatiquement, sur votre portefeuille. Passé ce délai, le Business est suspendu et le support Kuetu Shop suit votre dossier.`
                : " Le remboursement est en cours."}
        </p>
      ) : null}

      {BEFORE_HANDOVER_STAGES.includes(stage) ? (
        <div className="border-t border-zinc-100 pt-3">
          <p className="mb-2 text-xs text-zinc-500">
            {deal.sellerAdvanced
              ? `Votre paiement a été versé à ${trustWords(deal.shop?.businessType).thisVerified} pour préparer votre commande. Si ${trustWords(deal.shop?.businessType).pronoun} annule ou si le produit est indisponible, vous êtes remboursé en entier.`
              : "Votre paiement reste en attente jusqu’à la remise du produit."}
          </p>
          {cancelOpen ? (
            <div className="space-y-2">
              <textarea
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Raison de l’annulation"
                className="w-full rounded-lg border border-zinc-200 p-2 text-base outline-none focus:border-zinc-400 sm:text-sm"
              />
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={busy !== null}
                  onClick={() => setCancelOpen(false)}
                >
                  Retour
                </Button>
                <Button
                  className="flex-1 bg-red-600 text-white hover:bg-red-700"
                  disabled={busy !== null}
                  onClick={() => void requestCancel()}
                >
                  {busy === "request_cancel" ? "Envoi…" : "Envoyer la demande"}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="text-xs font-medium text-red-600 underline-offset-2 hover:underline"
              onClick={() => setCancelOpen(true)}
            >
              Demander l’annulation
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
