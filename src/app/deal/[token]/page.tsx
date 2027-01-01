"use client";

import {
    EMPTY_ADDRESS,
    KinshasaAddressForm,
    type AddressState,
} from "@/components/kinshasa-address-form";
import { PageLoader } from "@/components/page-loader";
import { PhoneField } from "@/components/phone-field";
import {
  PreorderBuyerPanel,
  type PreorderFulfillment,
} from "@/components/shipdeal/preorder-buyer-panel";
import { formatDay, variantLabel } from "@/components/shipdeal/preorder-ui";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { isValidContactPhone } from "@/lib/phone";
import { trustWords, type ShopKind } from "@/lib/business/shop-words";
import { cn, formatMoney } from "@/lib/utils";
import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { usePartnerAccount } from "@/lib/use-work-account";
import { statusWord } from "@/lib/status-words";
import { mediaCoverUrl } from "@/lib/media";

type ShipDealPayload = {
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
  note: string | null;
  expiresAt: string | null;
  orderId: string | null;
  paymentUrl: string;
  mode: "IN_STOCK" | "PREORDER";
  stage: string | null;
  optionColor: string | null;
  optionSize: string | null;
  allocatedQty: number;
  estimatedReadyAt: string | null;
  delayedAt: string | null;
  delayReason: string | null;
  readyAt: string | null;
  cancelReason: string | null;
  refundedCents: number;
  /** Prix déjà versé à la boutique vérifiée (ShipDeal 2.0) */
  sellerAdvanced?: boolean;
  /** Annulée, remboursement en attente que la boutique rende l'avance */
  refundDueAt?: string | null;
  refundDueDeadline?: string | null;
  fulfillments: PreorderFulfillment[];
  product: {
    id: string;
    title: string;
    images: string[];
    priceCents: number;
  };
  shop: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    verified: boolean;
    businessType?: ShopKind | null;
  };
  display: {
    publicLineCents: number;
    productLineCents: number;
    exclusiveLabel: string;
  };
};

export default function ShipDealPayPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const partner = usePartnerAccount();
  const [deal, setDeal] = useState<ShipDealPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef("");
  const [paying, setPaying] = useState(false);
  const [fulfillmentType, setFulfillmentType] = useState<"PICKUP" | "DELIVERY">(
    "PICKUP",
  );
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState<AddressState>(EMPTY_ADDRESS);

  const load = useCallback(async () => {
    if (!token) return;
    // Retour sur la page : le contenu est déjà là, on le rafraîchit sans l'effacer.
    if (loadedFor.current !== token) setLoading(true);
    setError(null);
    try {
      const { res, data } = await fetchJson<{
        deal?: ShipDealPayload;
        error?: string;
      }>(`/api/shipdeals/token/${token}`);
      if (!res.ok || !data?.deal) {
        setDeal(null);
        setError(data?.error ?? "Offre inaccessible");
        return;
      }
      setDeal(data.deal);
    } catch (cause) {
      setDeal(null);
      setError(cause instanceof Error ? cause.message : "Offre inaccessible");
    } finally {
      loadedFor.current = token;
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (isPending) return;
    if (!session?.user) {
      setLoading(false);
      setError(
        "Connectez-vous avec le compte acheteur pour ouvrir cette offre.",
      );
      return;
    }
    void load();
  }, [isPending, session?.user, load]);

  // `now` avance au moment de l'expiration : l'offre bascule en « expirée »
  // même si la page reste ouverte (sinon le bouton de paiement reste actif).
  const [now, setNow] = useState(() => Date.now());
  const expiresAtMs = deal?.expiresAt ? new Date(deal.expiresAt).getTime() : null;
  useEffect(() => {
    if (expiresAtMs === null) return;
    const delay = Math.min(Math.max(0, expiresAtMs - Date.now()) + 50, 2 ** 31 - 1);
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [expiresAtMs]);
  const expired = expiresAtMs !== null && expiresAtMs <= now;

  const payable =
    deal &&
    !expired &&
    (deal.status === "PENDING" || deal.status === "ACCEPTED") &&
    !deal.orderId;
  const preorder = deal?.mode === "PREORDER";

  async function pay() {
    if (!deal || !payable) return;
    const contactPhone = phone.trim();
    if (!isValidContactPhone(contactPhone)) {
      toast.error("Téléphone de contact invalide");
      return;
    }
    if (!preorder && fulfillmentType === "DELIVERY" && (!address.city.trim() || !address.commune.trim())) {
      toast.error("Adresse de livraison incomplète : ville et commune");
      return;
    }
    setPaying(true);
    try {
      const { res, data } = await fetchJson<{
        orderId?: string | null;
        preorder?: boolean;
        deal?: ShipDealPayload;
        error?: string;
      }>(`/api/shipdeals/token/${deal.token}/checkout`, {
        method: "POST",
        pin: {
          title: preorder ? "Payer la précommande" : "Payer l’offre",
          amounts: [{ currency: deal.currency, cents: deal.totalCents }],
        },
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // précommande : retrait ou livraison choisi quand le colis est prêt
          fulfillmentType: preorder ? "PICKUP" : fulfillmentType,
          contactPhone,
          deliveryCity: address.city,
          deliveryCommune: address.commune,
          deliveryQuartier: address.quartier,
          deliveryAvenue: address.avenue,
          deliveryParcelle: address.parcelle,
          deliveryLat: address.lat,
          deliveryLng: address.lng,
          idempotencyKey: `shipdeal-${deal.id}-${Date.now()}`,
        }),
      });
      if (res.ok && data?.preorder && data.deal) {
        toast.success("Précommande payée", {
          description: "Vous serez prévenu dès que votre colis est prêt.",
        });
        setDeal(data.deal);
        return;
      }
      if (!res.ok || !data?.orderId) {
        toast.error(data?.error ?? "Paiement impossible");
        void load();
        return;
      }
      toast.success("Paiement confirmé");
      router.push(`/orders/${data.orderId}`);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Paiement impossible",
      );
      void load();
    } finally {
      setPaying(false);
    }
  }

  if (isPending || loading) return <PageLoader />;

  if (!session?.user) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center gap-4 px-4 py-10">
        <p className="text-lg font-semibold text-zinc-900">ShopDeal privé</p>
        <p className="text-sm text-zinc-600">
          Connectez-vous avec le compte acheteur destinataire. La possession du
          lien ne suffit pas.
        </p>
        <Link
          href={`/auth/login?next=/deal/${token}`}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-[#00C853] px-4 text-sm font-semibold text-black hover:bg-[#00b34a]"
        >
          Se connecter
        </Link>
      </main>
    );
  }

  if (error || !deal) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center gap-3 px-4 py-10">
        <p className="text-lg font-semibold text-zinc-900">ShopDeal</p>
        <p className="text-sm text-red-600">{error ?? "Offre introuvable"}</p>
        <Link
          href="/"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-zinc-200 px-4 text-sm font-medium"
        >
          Retour
        </Link>
      </main>
    );
  }

  const currency = deal.currency;
  const image = mediaCoverUrl(deal.product.images);
  const variant = variantLabel(deal.optionColor, deal.optionSize);
  const eta = formatDay(deal.estimatedReadyAt);

  return (
    <main className="mx-auto max-w-lg px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black text-sm font-bold text-[#00C853]">
          SS
        </div>
        <div>
          <p className="text-xs uppercase tracking-wide text-zinc-500">
            Kuetu Shop
          </p>
          <h1 className="text-xl font-semibold text-zinc-900">
            {preorder ? "ShopDeal privé · Précommande" : "ShopDeal privé"}
          </h1>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#00C853]/40 bg-white shadow-sm">
        <div className="flex items-start gap-3 border-b border-zinc-100 p-4">
          {image ? (
            <Image
              src={image}
              alt={deal.product.title}
              width={72}
              height={72}
              className="h-[72px] w-[72px] rounded-xl object-cover"
              unoptimized
            />
          ) : (
            <div className="h-[72px] w-[72px] rounded-xl bg-zinc-100" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-zinc-900">
              {deal.product.title}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-zinc-600">
              {deal.shop.name}
              {deal.shop.verified ? (
                <span className="rounded-full bg-[#00C853]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00855A]">
                  {trustWords(deal.shop.businessType).verifiedShort}
                </span>
              ) : null}
            </p>
            {variant ? (
              <p className="mt-0.5 text-xs text-zinc-600">{variant}</p>
            ) : null}
            <p className="mt-1 text-xs text-zinc-500">
              Statut · {statusWord("shipdeal", deal.status)}
              {deal.expiresAt && deal.status !== "PAID"
                ? ` · expire ${new Date(deal.expiresAt).toLocaleString("fr-FR")}`
                : ""}
            </p>
          </div>
        </div>

        <div className="space-y-2 p-4 text-sm">
          <div className="flex justify-between text-zinc-500">
            <span>Prix initial</span>
            <span className="line-through">
              {formatMoney(deal.publicPriceCents, currency)}
            </span>
          </div>
          <div className="flex justify-between text-[#00855A]">
            <span>Réduction</span>
            <span>
              –
              {formatMoney(
                deal.discountCents / Math.max(1, deal.quantity),
                currency,
              )}{" "}
              ({deal.discountPercent} %)
            </span>
          </div>
          <div className="flex justify-between">
            <span>Quantité</span>
            <span>{deal.quantity}</span>
          </div>
          {deal.shippingCents > 0 ? (
            <div className="flex justify-between text-zinc-600">
              <span>Livraison</span>
              <span>{formatMoney(deal.shippingCents, currency)}</span>
            </div>
          ) : null}
          <div className="flex items-end justify-between border-t border-zinc-100 pt-3">
            <span className="font-medium text-zinc-900">Prix négocié</span>
            <span className="text-2xl font-bold text-[#00C853]">
              {formatMoney(deal.negotiatedCents, currency)}
            </span>
          </div>
          <div className="flex justify-between text-base font-semibold text-zinc-900">
            <span>Total à payer</span>
            <span>{formatMoney(deal.totalCents, currency)}</span>
          </div>
          {deal.note ? (
            <p className="rounded-lg bg-zinc-50 p-2 text-xs text-zinc-600">
              {deal.note}
            </p>
          ) : null}
          {preorder && deal.status !== "PAID" ? (
            <div className="rounded-lg bg-[#FF6600]/10 p-2 text-xs text-[#C24E00]">
              <p className="font-semibold">Produit en précommande</p>
              <p className="mt-0.5">
                Vous payez le produit maintenant. Le vendeur l’approvisionne
                {eta ? ` (disponibilité estimée : ${eta})` : ""}, puis vous
                choisissez le retrait ou la livraison quand il est prêt. Votre
                paiement est versé à {trustWords(deal.shop.businessType).thisVerified} pour préparer la
                commande. Si {trustWords(deal.shop.businessType).pronoun} annule ou si le produit est indisponible, vous
                êtes remboursé en entier.
              </p>
            </div>
          ) : null}
          <p className="pt-1 text-xs text-zinc-500">
            {deal.display.exclusiveLabel}
          </p>
        </div>
      </div>

      {preorder && deal.status === "PAID" ? (
        <PreorderBuyerPanel deal={deal} onDeal={setDeal} />
      ) : payable && partner ? (
        <p className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600">
          Un compte partenaire de livraison ne peut pas payer d’offre.
        </p>
      ) : payable ? (
        <div className="mt-6 space-y-4 rounded-2xl border border-zinc-200 p-4">
          {preorder ? null : (
          <div className="flex gap-2">
            {(["PICKUP", "DELIVERY"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFulfillmentType(mode)}
                className={cn(
                  "flex-1 rounded-xl border px-3 py-2 text-sm font-medium",
                  fulfillmentType === mode
                    ? "border-[#FF6600] bg-[#FF6600]/10 text-[#FF6600]"
                    : "border-zinc-200 text-zinc-600",
                )}
              >
                {mode === "PICKUP" ? "Retrait" : "Livraison"}
              </button>
            ))}
          </div>
          )}

          <PhoneField value={phone} onChange={setPhone} />

          {!preorder && fulfillmentType === "DELIVERY" ? (
            <KinshasaAddressForm value={address} onChange={setAddress} />
          ) : null}

          <Button
            className="h-12 w-full bg-[#00C853] text-base font-semibold text-black hover:bg-[#00b34a]"
            disabled={paying}
            onClick={() => void pay()}
          >
            {paying
              ? "Paiement…"
              : preorder
                ? "Payer la précommande"
                : "Accepter et payer"}
          </Button>
        </div>
      ) : (
        <p className="mt-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-600">
          {deal.status === "PAID"
            ? "Cette offre a déjà été payée."
            : expired || deal.status === "EXPIRED"
              ? "Cette offre a expiré."
              : deal.status === "CANCELLED"
                ? "Cette offre a été annulée."
                : "Cette offre n’est plus payable."}
        </p>
      )}
    </main>
  );
}
