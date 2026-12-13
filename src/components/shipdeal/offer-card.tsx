"use client";

/**
 * Carte d'une offre ShipDeal dans une conversation (web), même contenu que
 * la carte de l'app : prix initial, réduction, variante, disponibilité,
 * étape de la précommande et action selon le rôle.
 */
import { preorderStageLabel, formatDay, variantLabel } from "@/components/shipdeal/preorder-ui";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import { Clock, Loader2, Tag } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

export type ShipDealSnippet = {
  id: string;
  token: string;
  status: string;
  publicPriceCents: number;
  negotiatedCents: number;
  discountCents: number;
  discountPercent: number;
  quantity: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  note?: string | null;
  expiresAt?: string | null;
  mode?: string | null;
  stage?: string | null;
  optionColor?: string | null;
  optionSize?: string | null;
  estimatedReadyAt?: string | null;
  orderId?: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "En attente",
  COUNTERED: "Contre-proposition",
  ACCEPTED: "Acceptée",
  PAID: "Payée",
  EXPIRED: "Expirée",
  CANCELLED: "Annulée",
  REJECTED: "Refusée",
  DRAFT: "Brouillon",
};

export function ShipDealMessageCard({
  deal,
  isBuyer,
  onChanged,
}: {
  deal: ShipDealSnippet;
  isBuyer: boolean;
  onChanged?: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const preorder = deal.mode === "PREORDER";
  const paid = deal.status === "PAID";
  const payable = deal.status === "PENDING" || deal.status === "ACCEPTED";
  const unitDiscount = Math.round(deal.discountCents / Math.max(1, deal.quantity));
  const variant = variantLabel(deal.optionColor, deal.optionSize);
  const eta = formatDay(deal.estimatedReadyAt);
  const badge =
    preorder && paid && deal.stage
      ? preorderStageLabel(deal.stage)
      : (STATUS_LABEL[deal.status] ?? deal.status);
  const accent = preorder ? "#FF6600" : "#00C853";

  async function cancelOffer() {
    setCancelling(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/shipdeals/${deal.id}/cancel`,
      { method: "POST" },
    );
    setCancelling(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Annulation impossible");
      return;
    }
    toast.success("Offre annulée");
    onChanged?.();
  }

  const action = isBuyer
    ? payable
      ? { href: `/deal/${deal.token}`, label: preorder ? "Voir et précommander" : "Voir et payer" }
      : preorder && paid
        ? { href: `/deal/${deal.token}`, label: "Suivre ma précommande" }
        : paid && deal.orderId
          ? { href: `/orders/${deal.orderId}`, label: "Voir ma commande" }
          : null
    : preorder && paid
      ? { href: "/shops/shipdeals?tab=preorders", label: "Gérer la précommande" }
      : // le lien /deal/… est réservé à l'acheteur
        { href: "/shops/shipdeals", label: "Mes offres" };

  return (
    <div
      className="w-[min(85vw,20rem)] rounded-2xl border-2 bg-surface p-3 text-sm text-foreground"
      style={{ borderColor: accent }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold">
          {preorder ? (
            <Clock className="size-3.5" style={{ color: accent }} aria-hidden />
          ) : (
            <Tag className="size-3.5" style={{ color: accent }} aria-hidden />
          )}
          {preorder ? "Précommande ShipDeal" : "ShipDeal privé"}
        </p>
        <span
          className="max-w-[9rem] truncate rounded-full px-2 py-0.5 text-[11px] font-medium"
          style={{ backgroundColor: `${accent}26` }}
        >
          {badge}
        </span>
      </div>

      <dl className="mt-2 space-y-1 text-xs">
        <Row label="Prix initial">
          <span className="text-muted-foreground line-through">
            {formatMoney(deal.publicPriceCents, deal.currency)}
          </span>
        </Row>
        <Row label="Réduction">
          <span className="font-medium text-[#00C853]">
            –{formatMoney(unitDiscount, deal.currency)} ({deal.discountPercent} %)
          </span>
        </Row>
        {deal.quantity > 1 ? <Row label="Quantité">{deal.quantity}</Row> : null}
        {variant ? <Row label="Variante">{variant}</Row> : null}
        {preorder ? (
          <Row label="Disponibilité">{eta ? `vers le ${eta}` : "à confirmer"}</Row>
        ) : deal.shippingCents > 0 ? (
          <Row label="Livraison">{formatMoney(deal.shippingCents, deal.currency)}</Row>
        ) : null}
      </dl>

      <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2">
        <span className="font-medium">Prix négocié</span>
        <span className="text-base font-bold" style={{ color: accent }}>
          {formatMoney(deal.negotiatedCents, deal.currency)}
        </span>
      </div>

      {deal.note ? (
        <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-muted px-2 py-1.5 text-xs text-muted-foreground">
          {deal.note}
        </p>
      ) : null}

      <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
        {preorder
          ? isBuyer
            ? "Produit payé à l’avance, versé à cette boutique vérifiée pour préparer la commande. Remboursé en entier si elle annule. Livraison chiffrée quand le colis est prêt."
            : "Payée, le prix net arrive sur votre portefeuille pour préparer la commande. Livraison chiffrée quand le colis est prêt."
          : "Offre réservée exclusivement à cet acheteur."}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {action ? (
          <Link
            href={action.href}
            className="inline-flex h-9 flex-1 items-center justify-center rounded-xl border-2 px-3 text-xs font-semibold"
            style={{ borderColor: accent, color: accent }}
          >
            {action.label}
          </Link>
        ) : null}
        {!isBuyer && payable ? (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => void cancelOffer()}
            className={cn(
              "inline-flex h-9 cursor-pointer items-center justify-center rounded-xl border border-border px-3 text-xs font-medium text-muted-foreground",
              cancelling && "opacity-60",
            )}
          >
            {cancelling ? <Loader2 className="size-3.5 animate-spin" /> : "Annuler l’offre"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
