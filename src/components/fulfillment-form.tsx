"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { Bike, MapPin, MessageCircle, Package } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import { composeAddress } from "@/lib/address";
import type { CartPlanView } from "@/lib/delivery/cart-plan-view";
import { DeliveryPlanSummary } from "@/components/delivery-plan-summary";
import { formatMoney, cn } from "@/lib/utils";
import { tripModes, type Trip } from "@/lib/shipments/estimate";
import type { TransportMode } from "@/lib/transport/rules";
import { PhoneField } from "@/components/phone-field";
import { TransportChoice } from "@/components/shipments/transport-choice";
import {
  KinshasaAddressForm,
  type AddressState,
} from "@/components/kinshasa-address-form";
import {
  SavedAddresses,
  fetchSavedAddresses,
  savedToAddress,
  type SavedAddress,
} from "@/components/saved-addresses";

export type FulfillmentState = {
  fulfillmentType: "DELIVERY" | "PICKUP";
  /** Ville du référentiel ; le nom reste envoyé pour les anciennes versions. */
  deliveryCityId?: string | null;
  deliveryCity: string;
  deliveryCommune: string;
  deliveryQuartier: string;
  deliveryAvenue: string;
  deliveryParcelle: string;
  deliveryAddress: string;
  deliveryLat: number | null;
  deliveryLng: number | null;
  contactPhone: string;
  shippingCents: number;
  /** Transport boutique par boutique, chacune dans sa monnaie (panier). */
  shippingFees?: { currency: string; feeCents: number }[];
  distanceKm: number | null;
  /** Livraison refusée par le serveur (ville non desservie…) : ne pas payer. */
  quoteError?: string | null;
  /** Boutiques dans une autre ville : transport payé après la pesée du colis. */
  trips?: Trip[];
  transportMode?: TransportMode | null;
  /** Change pour redemander le prix après un refus « prix modifié ». */
  quoteTick?: number;
  /** Le prix d'une collecte entre boutiques a été affiché : le paiement peut la créer. */
  groupTransport?: boolean;
  /** Boutique sans transport vers cette ville (boutons « sur devis » / « écrire »). */
  blocked?: { shopId: string; productId: string; canQuote: boolean } | null;
  /** Ville pour laquelle l'acheteur a demandé un transport sur devis. */
  onQuoteCity?: string | null;
};

/** Articles d'une boutique, envoyés ensemble. */
export type ParcelItems = { shopId: string; items: { productId: string; quantity: number }[] };

type CourierPreview = {
  id: string;
  name: string;
  phone: string;
  address: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
  etaMinutes: number;
  etaText: string;
};

type Props = {
  /** Un colis par boutique : chacun a son propre transport. */
  parcels: ParcelItems[];
  productCents: number;
  currency?: string;
  defaultPhone?: string;
  value: FulfillmentState;
  onChange: (v: FulfillmentState) => void;
  compact?: boolean;
  /** Panier : les courses et regroupements sont calculés par le serveur. */
  cartPlan?: boolean;
  /** Panier : lignes payées quand ce n'est pas tout le panier. */
  cartItemIds?: string[];
};

export function FulfillmentForm({
  parcels,
  productCents,
  currency,
  defaultPhone = "",
  value,
  onChange,
  compact = false,
  cartPlan = false,
  cartItemIds,
}: Props) {
  const [quoting, setQuoting] = useState(false);
  const [plan, setPlan] = useState<CartPlanView | null>(null);
  const [courier, setCourier] = useState<CourierPreview | null>(null);
  const [addresses, setAddresses] = useState<SavedAddress[] | null>(null);
  // Le devis et les adresses arrivent après coup : ils complètent la dernière
  // saisie, pas celle du moment où ils ont été demandés.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  });
  const delivery = value.fulfillmentType === "DELIVERY";
  const trips = delivery && !value.quoteError ? (value.trips ?? []) : [];
  // Toutes les boutiques sont dans une autre ville : rien à payer maintenant.
  const allLater = trips.length > 0 && trips.length === parcels.length;
  // Contenu stable : `parcels` est recréé à chaque rendu du parent.
  const parcelsKey = JSON.stringify(parcels);
  const onlyKey = cartItemIds?.join() ?? "";

  function applyAddress(addr: AddressState, phone?: string | null) {
    onChange({
      ...latest.current,
      deliveryCityId: addr.cityId ?? null,
      deliveryCity: addr.city,
      deliveryCommune: addr.commune,
      deliveryQuartier: addr.quartier,
      deliveryAvenue: addr.avenue,
      deliveryParcelle: addr.parcelle,
      deliveryAddress: addr.city ? composeAddress(addr) : "",
      deliveryLat: addr.lat ?? null,
      deliveryLng: addr.lng ?? null,
      ...(phone ? { contactPhone: phone } : {}),
    });
  }

  useEffect(() => {
    if (!delivery || addresses) return;
    let alive = true;
    void fetchSavedAddresses().then((list) => {
      if (!alive) return;
      setAddresses(list);
      const first = list.find((a) => a.isDefault);
      if (first && !latest.current.deliveryCity) {
        applyAddress(savedToAddress(first), first.contactPhone);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delivery, addresses]);

  useEffect(() => {
    if (!value.contactPhone && defaultPhone) {
      onChange({ ...value, contactPhone: defaultPhone });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultPhone]);

  useEffect(() => {
    const list = JSON.parse(parcelsKey) as ParcelItems[];
    if (!delivery || !value.deliveryCity || list.length === 0) {
      if (value.shippingCents !== 0 || value.quoteError || value.trips?.length) {
        onChange({ ...value, shippingCents: 0, distanceKm: null, quoteError: null, trips: [], transportMode: null });
      }
      setCourier(null);
      setPlan(null);
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      setQuoting(true);
      const answers = await Promise.all(
        list.map(({ shopId, items }) =>
          fetchJson<{
            quote?: { shippingCents: number; distanceKm: number } | null;
            courier?: CourierPreview | null;
            transport?: Trip;
            error?: string;
            canRequestQuote?: boolean;
          }>("/api/shipping/quote", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              shopId,
              items,
              transport: true,
              onQuote: value.onQuoteCity === value.deliveryCity,
              cityId: value.deliveryCityId ?? null,
              city: value.deliveryCity,
              commune: value.deliveryCommune || null,
              lat: value.deliveryLat,
              lng: value.deliveryLng,
            }),
          }),
        ),
      );
      if (!alive) return;
      const refused = answers.find(({ res, data }) => !res.ok || (!data?.quote && !data?.transport));
      const found = refused ? [] : answers.flatMap(({ data }) => data?.transport ?? []);
      const only = answers.length === 1 ? answers[0]!.data : null;
      const local = refused ? [] : answers.flatMap(({ data }) => (data?.quote ? [data.quote.shippingCents] : []));
      // Garde le choix du client s'il reste possible, sinon le moyen conseillé.
      const kept = latest.current.transportMode;
      const mode = kept && tripModes(found).includes(kept) ? kept : (found[0]?.options[0]?.mode ?? null);
      // Courses réelles du panier (regroupements compris). Sans réponse, la somme
      // des courses séparées : jamais moins que le montant débité.
      const planned =
        cartPlan && !refused
          ? (
              await fetchJson<CartPlanView>("/api/cart/plan", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  deliveryCityId: value.deliveryCityId ?? null,
                  deliveryCity: value.deliveryCity,
                  deliveryCommune: value.deliveryCommune || null,
                  deliveryLat: value.deliveryLat,
                  deliveryLng: value.deliveryLng,
                  transportMode: mode,
                  cartItemIds,
                  transportOnQuote: value.onQuoteCity === value.deliveryCity,
                }),
              })
            ).data
          : null;
      if (!alive) return;
      const ready = planned?.missions ? planned : null;
      setPlan(ready);
      setQuoting(false);
      onChange({
        ...latest.current,
        shippingCents: ready?.shippingCents ?? local.reduce((sum, cents) => sum + cents, 0),
        shippingFees: ready
          ? [...ready.missions.flatMap((mission) => mission.shops), ...ready.collects]
          : undefined,
        distanceKm: only?.quote?.distanceKm ?? null,
        quoteError: refused ? (refused.data?.error ?? "Frais de transport indisponibles. Réessayez.") : null,
        trips: found,
        blocked: refused
          ? {
              shopId: list[answers.indexOf(refused)]!.shopId,
              productId: list[answers.indexOf(refused)]!.items[0]!.productId,
              canQuote: refused.data?.canRequestQuote === true,
            }
          : null,
        transportMode: mode,
        groupTransport: Boolean(ready),
      });
      setCourier(
        only?.quote && value.deliveryLat != null && value.deliveryLng != null
          ? (only.courier ?? null)
          : null,
      );
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
      setQuoting(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    delivery,
    onlyKey,
    value.deliveryCityId,
    value.deliveryCity,
    value.deliveryCommune,
    value.deliveryLat,
    value.deliveryLng,
    value.quoteTick,
    value.onQuoteCity,
    // Le regroupement entre boutiques dépend du moyen de transport choisi.
    cartPlan ? value.transportMode : null,
    parcelsKey,
  ]);

  const total = productCents + value.shippingCents;
  const router = useRouter();
  const [contacting, setContacting] = useState(false);

  /** Trajet fermé : conversation avec la boutique, message déjà écrit. */
  async function writeToShop(blocked: { shopId: string; productId: string }) {
    setContacting(true);
    try {
      const product = await fetchJson<{ product?: { title?: string } }>(
        `/api/products/${blocked.productId}`,
      );
      const { res, data } = await fetchJson<{
        conversation?: { id: string };
        error?: string;
      }>("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopId: blocked.shopId,
          productId: blocked.productId,
          message: `Bonjour, je veux acheter « ${product.data?.product?.title ?? "cet article"} » avec livraison vers ${value.deliveryCity.trim()}. Pouvez-vous me proposer un transport ?`,
        }),
      });
      if (!res.ok || !data?.conversation?.id) {
        toast.error(data?.error ?? "Impossible d'ouvrir la discussion.");
        return;
      }
      router.push(`/messages/${data.conversation.id}`);
    } finally {
      setContacting(false);
    }
  }
  const hasPosition = value.deliveryLat != null && value.deliveryLng != null;

  const addressValue: AddressState = {
    cityId: value.deliveryCityId ?? null,
    city: value.deliveryCity,
    commune: value.deliveryCommune,
    quartier: value.deliveryQuartier,
    avenue: value.deliveryAvenue,
    parcelle: value.deliveryParcelle,
    lat: value.deliveryLat,
    lng: value.deliveryLng,
  };

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-surface p-4">
      <p className="text-[11px] leading-relaxed text-trust">
        Tu paies. On bloque. Le vendeur est payé quand tu reçois.
      </p>
      <p className="font-heading text-sm font-bold">Livraison ou retrait</p>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["PICKUP", compact ? "Retirer" : "Retrait boutique"],
            ["DELIVERY", compact ? "Livrer ici" : "Livraison"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() =>
              onChange({
                ...value,
                fulfillmentType: key,
                shippingCents: key === "PICKUP" ? 0 : value.shippingCents,
              })
            }
            className={cn(
              "rounded-xl border px-3 py-2.5 text-xs font-semibold",
              value.fulfillmentType === key
                ? "border-primary bg-primary text-white"
                : "border-border bg-surface-2",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <PhoneField
        value={value.contactPhone}
        onChange={(contactPhone) => onChange({ ...value, contactPhone })}
      />

      {delivery && (
        <>
          {addresses ? (
            <SavedAddresses
              addresses={addresses}
              onAddresses={setAddresses}
              current={addressValue}
              contactPhone={value.contactPhone}
              onPick={(a) => applyAddress(savedToAddress(a), a.contactPhone)}
            />
          ) : null}
          <KinshasaAddressForm
            enableMap
            compact={compact}
            autoLocate={addresses?.length === 0}
            value={addressValue}
            onChange={(addr) => applyAddress(addr)}
          />
          {value.quoteError ? (
            <div className="space-y-2">
              <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                {value.quoteError}
              </p>
              {cartPlan && value.blocked?.canQuote ? (
                <Button
                  type="button"
                  className="h-11 w-full gap-1.5 bg-trust font-bold text-trust-foreground hover:bg-trust/90"
                  onClick={() => onChange({ ...value, onQuoteCity: value.deliveryCity })}
                >
                  <Package className="size-4" />
                  Commander avec transport sur devis
                </Button>
              ) : null}
              {value.blocked ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full gap-1.5 font-bold"
                  disabled={contacting}
                  onClick={() => void writeToShop(value.blocked!)}
                >
                  <MessageCircle className="size-4" />
                  Écrire à la boutique
                </Button>
              ) : null}
            </div>
          ) : trips.length > 0 ? (
            <TransportChoice
              trips={trips}
              mode={value.transportMode ?? null}
              onMode={(transportMode) => onChange({ ...value, transportMode })}
            />
          ) : value.deliveryCity && (
            <p className="text-xs text-muted-foreground">
              {quoting
                ? "Calcul du transport…"
                : `Transport ≈ ${formatMoney(value.shippingCents, currency)}${
                    value.distanceKm != null
                      ? ` · ${value.distanceKm} km`
                      : ""
                  }`}
            </p>
          )}
          {plan && !quoting && !value.quoteError ? <DeliveryPlanSummary plan={plan} /> : null}
        </>
      )}

      {value.fulfillmentType === "PICKUP" && (
        <p className="text-xs text-trust">
          Transport 0$ — un reçu virtuel sera généré pour retirer le colis en
          boutique.
        </p>
      )}

      <div className="rounded-xl border border-border bg-black/30 p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Produit</span>
          <span>{formatMoney(productCents, currency)}</span>
        </div>
        <div className="mt-1 flex items-start justify-between gap-3">
          <span className="shrink-0 text-muted-foreground">Transport</span>
          <div className="min-w-0 text-right">
            <p className="font-medium">
              {value.quoteError
                ? "—"
                : allLater
                  ? "après la pesée"
                  : formatMoney(value.shippingCents, currency)}
            </p>
            {trips.length > 0 && !allLater ? (
              <p className="text-[11px] text-muted-foreground">+ l’envoi vers une autre ville, après la pesée</p>
            ) : null}
            {delivery && hasPosition && !value.quoteError && parcels.length === 1 && trips.length === 0 && (
              <div className="mt-1.5 space-y-0.5 text-left sm:text-right">
                {quoting && !courier ? (
                  <p className="text-[11px] text-muted-foreground">
                    Recherche livreur…
                  </p>
                ) : courier ? (
                  <>
                    <p className="flex items-center justify-end gap-1 text-[11px] font-semibold text-trust">
                      <Bike className="size-3 shrink-0" />
                      <span className="truncate">{courier.name}</span>
                    </p>
                    <p className="flex items-start justify-end gap-1 text-[10px] text-muted-foreground">
                      <MapPin className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-2">
                        {courier.address?.trim() ||
                          `${courier.lat.toFixed(4)}, ${courier.lng.toFixed(4)}`}
                        {` · ${courier.distanceKm} km · ETA ${courier.etaText}`}
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-amber-500/90">
                    Aucun livreur dispo à proximité
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="mt-2 flex justify-between font-heading text-base font-bold text-trust">
          <span>{trips.length > 0 ? "À payer maintenant" : compact ? "À payer" : "Total à débiter"}</span>
          <span>{formatMoney(total, currency)}</span>
        </div>
      </div>
    </div>
  );
}
