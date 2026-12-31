"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { Check, Megaphone, Pencil, Phone, Plus, Users } from "lucide-react";
import { formatMoney, cn } from "@/lib/utils";
import { composePhone, isValidContactPhone, splitPhone } from "@/lib/phone";
import { PhoneField } from "@/components/phone-field";
import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { MediaUploader } from "@/components/media-uploader";
import { MediaThumb } from "@/components/media-thumb";
import { ProductImageCarousel } from "@/components/product-image-carousel";
import {
  EMPTY_ADDRESS,
  KinshasaAddressForm,
  type AddressState,
} from "@/components/kinshasa-address-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ShopPicker } from "@/components/shop-picker";
import { askConfirm } from "@/lib/confirm";
import { clearWantedCaches, notifyWantedUpdated } from "@/lib/wanted-list-events";
import { statusWord } from "@/lib/status-words";
import { fetchMyShops } from "@/lib/my-shops";

type Offer = {
  id: string;
  priceCents: number;
  message: string | null;
  images: string[];
  condition: string;
  status: string;
  overBudget: boolean;
  kycApproved?: boolean;
  sellerCommune: string | null;
  sellerQuartier: string | null;
  sellerAddress: string | null;
  sellerPhone: string | null;
  sellerLat?: number | null;
  sellerLng?: number | null;
  mine: boolean;
  seller: { id: string; name: string };
  shop: {
    id: string;
    name: string;
    slug: string;
    isOccasionStall: boolean;
  };
};

type RequestDetail = {
  id: string;
  title: string;
  description: string | null;
  images: string[];
  category: string;
  budgetCents: number;
  currency: string;
  condition: "NEW_SHOP" | "USED";
  quantity: number | null;
  city: string;
  commune: string | null;
  status: string;
  isOwner: boolean;
  /** Auteur seulement : aucune offre reçue. */
  canEdit?: boolean;
  /** Demandes ouvertes, puis personnes intéressées, pour le même article. */
  requestCount: number;
  interestCount: number;
  interested: boolean;
  _count: { offers: number };
  /** Auteur et vendeur choisi seulement. */
  buyer?: { id: string; name: string };
  /** Toutes pour l'auteur, la sienne pour un vendeur. */
  offers: Offer[];
};

type CatalogHit = {
  id: string;
  title: string;
  priceCents: number;
  images: string[];
  shop: { name: string };
};

export default function WantedDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const [request, setRequest] = useState<RequestDetail | null>(null);
  const [catalog, setCatalog] = useState<CatalogHit[]>([]);
  const [loading, setLoading] = useState(true);
  const [shops, setShops] = useState<
    { id: string; name: string; isOccasionStall?: boolean }[]
  >([]);
  const [shopId, setShopId] = useState("");
  const [price, setPrice] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [address, setAddress] = useState<AddressState>(EMPTY_ADDRESS);
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState<Offer | null>(null);
  const [intent, setIntent] = useState<"PICKUP" | "DELIVERY" | "SELLER_DROP">(
    "PICKUP",
  );
  const [rail, setRail] = useState<"SHIPSHOP" | "OFF_PLATFORM">("SHIPSHOP");
  const [waiver, setWaiver] = useState(false);
  const [contactPhone, setContactPhone] = useState("");
  const [shipCents, setShipCents] = useState(0);
  const [shipError, setShipError] = useState<string | null>(null);

  usePageBack({ fallbackHref: "/wanted" });

  async function load(opts?: { quiet?: boolean }) {
    const { res, data } = await fetchJson<{
      request?: RequestDetail;
      catalog?: CatalogHit[];
      error?: string;
    }>(`/api/wanted/${id}`);
    if (!res.ok || !data?.request) {
      if (!opts?.quiet) {
        toast.error(data?.error ?? "Demande introuvable");
        setRequest(null);
      }
      return;
    }
    setRequest(data.request);
    setCatalog(data.catalog ?? []);
  }

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void loadRef.current({ quiet: true });
    };
    const timer = window.setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [id]);

  useEffect(() => {
    if (!accepting || intent !== "DELIVERY" || !address.city) {
      setShipCents(0);
      setShipError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchJson<{ quote?: { shippingCents?: number }; error?: string }>(
        "/api/shipping/quote",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shopId: accepting.shop.id,
            cityId: address.cityId ?? null,
            city: address.city,
            commune: address.commune || null,
            lat: address.lat ?? null,
            lng: address.lng ?? null,
            currency: request?.currency,
          }),
        },
      ).then(({ res, data }) => {
        setShipCents(data?.quote?.shippingCents ?? 0);
        setShipError(res.ok ? null : (data?.error ?? "Frais de transport indisponibles"));
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    accepting,
    intent,
    address.cityId,
    address.city,
    address.commune,
    address.lat,
    address.lng,
    request?.currency,
  ]);

  useEffect(() => {
    if (!session) return;
    fetchMyShops<{
      shops?: { id: string; name: string; isOccasionStall?: boolean }[];
    }>().then(({ data }) => {
      const list = (data?.shops ?? []).filter((s) => !s.isOccasionStall);
      setShops(list);
      if (list[0]) setShopId(list[0].id);
    });
  }, [session]);

  async function submitOffer() {
    if (!session) {
      router.push("/auth/login");
      return;
    }
    const priceCents = Math.round(parseFloat(price || "0") * 100);
    if (!priceCents || priceCents < 100) {
      toast.error("Prix minimum 1$");
      return;
    }
    const contactPhone = (() => {
      const parts = splitPhone(phone);
      return composePhone(parts.dial, parts.national);
    })();
    if (!isValidContactPhone(contactPhone)) {
      toast.error("Indiquez un téléphone de contact avec l’indicatif pays");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string; code?: string }>(
      `/api/wanted/${id}/offers`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priceCents,
          phone: contactPhone,
          message: message.trim() || null,
          images,
          shopId: request?.condition === "NEW_SHOP" ? shopId : null,
          commune: address.commune || null,
          quartier: address.quartier || null,
          avenue: address.avenue || null,
          parcelle: address.parcelle || null,
          lat: address.lat,
          lng: address.lng,
        }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      if (data?.code === "KYC_REQUIRED") {
        toast.error(data.error ?? "KYC requis");
        router.push("/kyc");
        return;
      }
      toast.error(data?.error ?? "Offre impossible");
      return;
    }
    toast.success("Offre envoyée");
    setPrice("");
    setPhone("");
    setMessage("");
    setImages([]);
    setAddress(EMPTY_ADDRESS);
    notifyWantedUpdated(id);
    router.push("/");
  }

  async function toggleInterest() {
    if (!request) return;
    if (!session) {
      router.push("/auth/login");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{
      interested: boolean;
      interestCount: number;
      requestCount: number;
      error?: string;
    }>(`/api/wanted/${id}/interest`, { method: request.interested ? "DELETE" : "POST" });
    setBusy(false);
    if (!res.ok || !data) {
      toast.error(data?.error ?? "Impossible d’enregistrer ton intérêt");
      return;
    }
    clearWantedCaches();
    setRequest((now) =>
      now && {
        ...now,
        interested: data.interested,
        interestCount: data.interestCount,
        requestCount: data.requestCount,
      },
    );
  }

  async function closeRequest() {
    const sure = await askConfirm({
      title: "Clôturer cette demande ?",
      description: "Elle disparaît du marché et les vendeurs ne peuvent plus répondre.",
      confirmLabel: "Clôturer",
    });
    if (!sure) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/wanted/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "CANCELLED" }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Clôture impossible");
      return;
    }
    clearWantedCaches();
    toast.success("Demande clôturée");
    void load();
  }

  async function contact(shopIdTo: string) {
    if (!session || !request) {
      router.push("/auth/login");
      return;
    }
    const { res, data } = await fetchJson<{
      conversation?: { id: string };
      error?: string;
    }>("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopId: shopIdTo,
        wantedRequestId: request.id,
        message: `À propos de « ${request.title} »`,
      }),
    });
    if (!res.ok || !data?.conversation) {
      toast.error(data?.error ?? t("feed.conversationFailed"));
      return;
    }
    router.push(`/messages/${data.conversation.id}`);
  }

  async function checkout() {
    if (!accepting) return;
    if (intent === "DELIVERY" && rail === "SHIPSHOP" && (!address.city || shipError)) {
      toast.error(shipError ?? "Choisissez la ville de livraison");
      return;
    }
    if (rail === "OFF_PLATFORM" && !waiver) {
      toast.error(
        "Sans paiement Kwetu Shop, pas de preuve ni de remboursement. Cochez l’avertissement.",
      );
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{
      error?: string;
      paymentRail?: string;
      handoverId?: string;
      orderId?: string;
      needed?: number;
      balance?: number;
    }>(`/api/wanted/${id}/offers/${accepting.id}/checkout`, {
      method: "POST",
      pin: {
        title: "Accepter l’offre",
        amounts: [
          {
            currency: request?.currency ?? "USD",
            cents: accepting.priceCents + (intent === "DELIVERY" ? shipCents : 0),
          },
        ],
      },
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        paymentRail: rail,
        fulfillmentType: intent,
        waiver: rail === "OFF_PLATFORM" ? true : undefined,
        deliveryCity: address.city || null,
        deliveryCommune: address.commune || null,
        deliveryQuartier: address.quartier || null,
        deliveryAvenue: address.avenue || null,
        deliveryParcelle: address.parcelle || null,
        deliveryLat: address.lat ?? null,
        deliveryLng: address.lng ?? null,
        contactPhone: rail === "SHIPSHOP" ? contactPhone : undefined,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Acceptation impossible");
      if (res.status === 402) router.push("/wallet");
      return;
    }
    setAccepting(null);
    notifyWantedUpdated(id);
    if (data?.paymentRail === "OFF_PLATFORM") {
      toast.success("Offre acceptée hors Kwetu Shop — pas de remboursement");
      void load();
      return;
    }
    toast.success("Payé — présente le QR à la remise");
    if (data?.handoverId) {
      router.push(`/orders/ticket/${data.handoverId}`);
      return;
    }
    if (data?.orderId) router.push(`/orders/${data.orderId}`);
  }

  if (loading) return <PageLoader />;
  if (!request) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted-foreground">
        Demande introuvable
      </p>
    );
  }

  const isSeeker = request.isOwner;
  const offerCount = request._count.offers;
  const open = request.status === "OPEN";
  const canOffer = Boolean(session) && !isSeeker && request.status === "OPEN";

  return (
    <div className="mx-auto max-w-lg space-y-5 px-4 pb-10 pt-2">
      {request.images.length > 0 && (
        <div className="overflow-hidden rounded-2xl">
          <ProductImageCarousel images={request.images} />
        </div>
      )}
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {request.condition === "USED" ? t("wanted.used") : t("wanted.newShop")}
          {` · ${[request.commune, request.city].filter(Boolean).join(", ")}`}
        </p>
        <h1 className="font-heading text-xl font-bold">{request.title}</h1>
        <p className="mt-1 text-sm text-trust">
          {t("wanted.budget")} {formatMoney(request.budgetCents, request.currency)}
          {request.quantity ? ` · Quantité ${request.quantity}` : ""}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {request.buyer && !isSeeker ? `${request.buyer.name} · ` : ""}
          {t(`categories.${request.category}` as MessagePath)} · {statusWord("wanted", request.status)}
        </p>
        {request.description && (
          <p className="mt-3 whitespace-pre-wrap text-sm">{request.description}</p>
        )}
        {open ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1">
              <Megaphone aria-hidden className="size-3.5 text-[#FF5A1F]" />
              {request.requestCount} demande{request.requestCount > 1 ? "s" : ""} pour cet article
            </span>
            {request.interestCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Users aria-hidden className="size-3.5" />
                {request.interestCount} intéressé{request.interestCount > 1 ? "s" : ""}
              </span>
            ) : null}
            {isSeeker ? null : (
              <Button
                size="sm"
                variant={request.interested ? "secondary" : "outline"}
                aria-pressed={request.interested}
                disabled={busy}
                onClick={toggleInterest}
              >
                {request.interested ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                Moi aussi
              </Button>
            )}
          </div>
        ) : null}
        {isSeeker && open ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {request.canEdit ? (
              <Button size="sm" variant="outline" onClick={() => router.push(`/wanted/${id}/edit`)}>
                <Pencil className="size-3.5" />
                Modifier
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy} onClick={closeRequest}>
              Clôturer
            </Button>
          </div>
        ) : null}
      </div>

      {catalog.length > 0 && (
        <div>
          <h2 className="mb-2 font-heading text-sm font-bold">
            {t("wanted.alreadyInShop")}
          </h2>
          <div className="space-y-2">
            {catalog.map((p) => (
              <Link
                key={p.id}
                href={`/product/${p.id}`}
                className="flex gap-2 rounded-xl border border-border p-2"
              >
                <div className="size-12 overflow-hidden rounded-lg bg-muted">
                  <MediaThumb src={p.images[0]} className="size-full object-cover" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{p.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.shop.name} · {formatMoney(p.priceCents)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 font-heading text-sm font-bold">
          {isSeeker || request.offers.length === 0 ? "Offres" : "Mon offre"}
        </h2>
        {!isSeeker && offerCount > 0 ? (
          <p className="mb-2 text-sm text-muted-foreground">
            {offerCount > 1
              ? `${offerCount} offres reçues. Seul l’auteur de la demande voit les prix.`
              : "1 offre reçue. Seul l’auteur de la demande voit le prix."}
          </p>
        ) : null}
        {request.offers.length === 0 ? (
          offerCount > 0 ? null : (
            <p className="text-sm text-muted-foreground">Pas encore d’offre.</p>
          )
        ) : (
          <ul className="space-y-2">
            {request.offers.map((o) => (
              <li
                key={o.id}
                className="rounded-2xl border border-border bg-surface-2 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold">{o.seller.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {o.shop.name}
                      {o.shop.isOccasionStall ? " · occasion" : ""}
                      {o.kycApproved ? " · KYC" : ""}
                      {o.sellerCommune ? ` · ${o.sellerCommune}` : ""}
                    </p>
                    {o.images[0] ? (
                      <div className="mt-2 size-16 overflow-hidden rounded-lg bg-muted">
                        <MediaThumb
                          src={o.images[0]}
                          className="size-full object-cover"
                        />
                      </div>
                    ) : null}
                    {o.sellerPhone && (
                      <a
                        href={`tel:${o.sellerPhone}`}
                        className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-primary"
                      >
                        <Phone className="size-3.5" />
                        {o.sellerPhone}
                      </a>
                    )}
                  </div>
                  <p
                    className={cn(
                      "text-sm font-bold",
                      o.overBudget && "text-amber-400",
                    )}
                  >
                    {formatMoney(o.priceCents)}
                  </p>
                </div>
                {o.overBudget && (
                  <p className="mt-1 text-[10px] text-amber-400">
                    {t("wanted.overBudget")}
                  </p>
                )}
                {o.message && (
                  <p className="mt-2 text-xs text-muted-foreground">{o.message}</p>
                )}
                {o.sellerAddress && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {o.sellerAddress}
                  </p>
                )}
                <p className="mt-1 text-[10px] uppercase text-muted-foreground">
                  {statusWord("wantedOffer", o.status)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {o.mine ? null : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => contact(o.shop.id)}
                    >
                      {t("wanted.contact")}
                    </Button>
                  )}
                  {isSeeker && o.status === "PENDING" && request.status === "OPEN" && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => setAccepting(o)}
                    >
                      {t("wanted.accept")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canOffer && (
        <div className="space-y-3 rounded-2xl border border-border p-4">
          <h2 className="font-heading text-sm font-bold">{t("wanted.iHaveIt")}</h2>
          {request.condition === "USED" && (
            <p className="text-xs text-muted-foreground">
              Un compte acheteur suffit pour une occasion. Pas besoin de
              Business ni de devenir vendeur.
            </p>
          )}
          {request.condition === "NEW_SHOP" && (
            <div className="space-y-1">
              <Label>Business</Label>
              {shops.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Créez un Business pour proposer du neuf.{" "}
                  <Link href="/onboarding" className="text-primary">
                    Devenir vendeur
                  </Link>
                </p>
              ) : (
                <ShopPicker
                  shops={shops}
                  value={shopId}
                  hideWhenSingle={false}
                  onChange={setShopId}
                />
              )}
            </div>
          )}
          <div className="space-y-1">
            <Label>Votre prix (USD)</Label>
            <Input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="bg-surface-2"
            />
          </div>
          <PhoneField
            id="wanted-offer-phone"
            label="Téléphone de contact"
            value={phone}
            onChange={setPhone}
          />
          <MediaUploader urls={images} onChange={setImages} max={6} />
          <Textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="État, délai, précisions…"
            className="bg-surface-2"
            rows={3}
          />
          <KinshasaAddressForm value={address} onChange={setAddress} />
          <Button
            className="w-full"
            disabled={busy || (request.condition === "NEW_SHOP" && !shopId)}
            onClick={submitOffer}
          >
            {t("wanted.iHaveIt")}
          </Button>
        </div>
      )}

      {accepting ? (
        <div className="space-y-3 rounded-2xl border border-primary/40 p-4">
          <h2 className="font-heading text-sm font-bold">
            Accepter {accepting.seller.name} ·{" "}
            {formatMoney(accepting.priceCents, request.currency)}
            {intent === "DELIVERY" && shipCents > 0
              ? ` + transport ${formatMoney(shipCents, request.currency)}`
              : ""}
          </h2>
          {intent === "DELIVERY" && shipError ? (
            <p role="alert" className="text-xs text-amber-500">
              {shipError}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Paiement Kwetu Shop = traces, QR et argent bloqué jusqu’à la remise, comme au Business.
            Sans paiement Kwetu Shop, pas de preuve ni de remboursement.
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["PICKUP", "Je vais le chercher"],
                ["DELIVERY", "Livreur Kwetu Shop"],
                ["SELLER_DROP", "Le vendeur apporte"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={intent === value ? "default" : "outline"}
                onClick={() => setIntent(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={rail === "SHIPSHOP" ? "default" : "outline"}
              onClick={() => setRail("SHIPSHOP")}
            >
              Payer sur Kwetu Shop
            </Button>
            <Button
              size="sm"
              variant={rail === "OFF_PLATFORM" ? "default" : "outline"}
              onClick={() => setRail("OFF_PLATFORM")}
            >
              Hors Kwetu Shop
            </Button>
          </div>
          {rail === "SHIPSHOP" ? (
            <PhoneField
              id="wanted-checkout-phone"
              label="Téléphone de contact"
              value={contactPhone}
              onChange={setContactPhone}
            />
          ) : (
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={waiver}
                onChange={(e) => setWaiver(e.target.checked)}
              />
              Je comprends : pas de trace Kwetu Shop = pas de remboursement.
            </label>
          )}
          {intent === "DELIVERY" ? (
            <KinshasaAddressForm value={address} onChange={setAddress} />
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setAccepting(null)}
            >
              Annuler
            </Button>
            <Button className="flex-1" disabled={busy} onClick={checkout}>
              {rail === "SHIPSHOP" ? "Payer et confirmer" : "Accepter hors piste"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
