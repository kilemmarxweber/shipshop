"use client";

/**
 * « Faire une offre » depuis une conversation (web), comme dans l'app :
 * offre ShipDeal en stock, ou précommande (boutique vérifiée) avec variante
 * exacte et date de disponibilité estimée.
 */
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import { Clock, Loader2, Lock, Package, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

export type OfferOptions = {
  colors: string[];
  sizes: string[];
  stock: number;
  currency?: string;
  preorder: {
    canPreorder: boolean;
    verified: boolean;
    block: "FEATURE_OFF" | "SHOP_NOT_VERIFIED" | "PILOT_OFF" | null;
    message: string | null;
  };
};

type Mode = "IN_STOCK" | "PREORDER";

const EXPIRY_CHOICES = [
  { hours: 24, label: "24 h" },
  { hours: 48, label: "48 h" },
  { hours: 72, label: "3 jours" },
  { hours: 168, label: "7 jours" },
] as const;

/** Consignes ShipDeal, selon le type d'offre. */
const RULES: Record<Mode, string[]> = {
  IN_STOCK: [
    "Le prix négocié ne dépasse jamais le prix public.",
    "Offre personnelle : seul ce client peut la payer, dans Kwetu Shop.",
    "Payée, elle devient une commande normale : argent bloqué jusqu’à la remise, QR de remise, commission.",
  ],
  PREORDER: [
    "Réservée aux boutiques vérifiées : vendez un produit pas encore en stock.",
    "Le client paie le produit maintenant. Le prix net (commission déduite) arrive tout de suite sur votre portefeuille pour préparer la commande.",
    "Annulation ou produit indisponible : ce montant est repris sur votre portefeuille et le client est remboursé en entier.",
    "La date est une estimation, pas une garantie : prévenez le client en cas de retard.",
    "Pas de livraison à l’avance : les frais sont calculés quand le colis est prêt et payés à part.",
    "Suivez approvisionnement, réception et colis prêts dans Boutique › ShopDeals › Précommandes.",
  ],
};

function parseCents(text: string) {
  const value = Number(text.replace(",", ".").trim());
  return Number.isFinite(value) ? Math.round(value * 100) : Number.NaN;
}

/** Bornes du sélecteur de date : demain → dans 12 mois (format AAAA-MM-JJ). */
function etaBounds() {
  const day = 24 * 3600 * 1000;
  const iso = (time: number) => {
    const d = new Date(time);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  };
  const now = Date.now();
  return { min: iso(now + day), max: iso(now + 365 * day) };
}

/** Date choisie → ISO à midi UTC (comme l'app), ou null si hors bornes. */
function etaIso(value: string, bounds: { min: string; max: string }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (value < bounds.min || value > bounds.max) return null;
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function ShipDealOfferDialog({
  open,
  onOpenChange,
  conversationId,
  productId,
  productTitle,
  publicPriceCents,
  offerOptions,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  productId: string;
  productTitle: string;
  publicPriceCents: number;
  offerOptions: OfferOptions | null;
  onCreated: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        {open ? (
          <OfferForm
            conversationId={conversationId}
            productId={productId}
            productTitle={productTitle}
            publicPriceCents={publicPriceCents}
            offerOptions={offerOptions}
            onDone={() => {
              onOpenChange(false);
              onCreated();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function OfferForm({
  conversationId,
  productId,
  productTitle,
  publicPriceCents,
  offerOptions,
  onDone,
}: {
  conversationId: string;
  productId: string;
  productTitle: string;
  publicPriceCents: number;
  offerOptions: OfferOptions | null;
  onDone: () => void;
}) {
  const currency = offerOptions?.currency ?? "USD";
  const colors = offerOptions?.colors ?? [];
  const sizes = offerOptions?.sizes ?? [];
  const access = offerOptions?.preorder ?? null;
  const canPreorder = Boolean(access?.canPreorder);
  const outOfStock = offerOptions != null && offerOptions.stock < 1;

  // Produit épuisé et boutique autorisée : précommande proposée d'office.
  const [modeChoice, setModeChoice] = useState<Mode | null>(null);
  const mode: Mode = modeChoice ?? (outOfStock && canPreorder ? "PREORDER" : "IN_STOCK");
  const preorder = mode === "PREORDER";
  const [bounds] = useState(etaBounds);
  const [negotiated, setNegotiated] = useState(
    String(Math.round(publicPriceCents * 0.85) / 100),
  );
  const [quantity, setQuantity] = useState("1");
  const [shipping, setShipping] = useState("0");
  const [color, setColor] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [eta, setEta] = useState("");
  const [note, setNote] = useState("");
  const [expiresHours, setExpiresHours] = useState<number>(48);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const negotiatedCents = parseCents(negotiated);
  const qty = Math.max(1, Math.min(100, Math.floor(Number(quantity) || 1)));
  const shippingCents = preorder ? 0 : Math.max(0, parseCents(shipping) || 0);
  const etaValue = preorder ? etaIso(eta, bounds) : null;

  const preview = useMemo(() => {
    if (!Number.isFinite(negotiatedCents) || negotiatedCents < 0) return null;
    if (negotiatedCents > publicPriceCents) return null;
    const discountPercent =
      publicPriceCents === 0
        ? 0
        : Number((((publicPriceCents - negotiatedCents) / publicPriceCents) * 100).toFixed(1));
    return {
      unitDiscountCents: publicPriceCents - negotiatedCents,
      discountPercent,
      productCents: negotiatedCents * qty,
      totalCents: negotiatedCents * qty + shippingCents,
    };
  }, [negotiatedCents, publicPriceCents, qty, shippingCents]);

  const missing: string | null = !preview
    ? "Le prix négocié doit être inférieur ou égal au prix public."
    : preorder && colors.length > 0 && !color
      ? "Choisissez la couleur commandée."
      : preorder && sizes.length > 0 && !size
        ? "Choisissez la taille commandée."
        : preorder && !etaValue
          ? eta
            ? "Date invalide : choisissez un jour après aujourd’hui, dans les 12 mois."
            : "Indiquez la date de disponibilité estimée."
          : !preorder && outOfStock
            ? "Stock à 0 : mettez à jour le stock du produit ou envoyez une précommande."
            : !preorder && offerOptions != null && qty > offerOptions.stock
              ? `Stock disponible : ${offerOptions.stock}.`
              : null;

  function pickMode(next: Mode) {
    if (next === "PREORDER" && !canPreorder) {
      setError(access?.message ?? "La précommande est réservée aux boutiques vérifiées.");
      return;
    }
    setError(null);
    setModeChoice(next);
  }

  async function submit() {
    if (missing || !preview) {
      setError(missing ?? "Offre incomplète");
      return;
    }
    setError(null);
    setBusy(true);
    const expiresAt = new Date(Date.now() + expiresHours * 3600_000).toISOString();
    const { res, data } = await fetchJson<{ error?: string }>("/api/shipdeals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId,
        productId,
        negotiatedCents,
        quantity: qty,
        shippingCents,
        note: note.trim() || null,
        expiresAt,
        send: true,
        ...(preorder
          ? { mode: "PREORDER", optionColor: color, optionSize: size, estimatedReadyAt: etaValue }
          : {}),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      // affichée dans la fenêtre : un toast passerait sous la modale
      setError(data?.error ?? "Création impossible");
      return;
    }
    toast.success(preorder ? "Précommande envoyée" : "ShopDeal envoyé");
    onDone();
  }

  const accent = preorder ? "#FF6600" : "#00C853";

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Faire une offre</DialogTitle>
        <DialogDescription>
          {productTitle} · prix public {formatMoney(publicPriceCents, currency)}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label>Type d’offre</Label>
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1" role="radiogroup">
          {(
            [
              ["IN_STOCK", "En stock", Package],
              ["PREORDER", "Précommande", Clock],
            ] as const
          ).map(([key, label, Icon]) => {
            const on = mode === key;
            const locked = key === "PREORDER" && !canPreorder;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={on}
                aria-disabled={locked}
                onClick={() => pickMode(key)}
                className={cn(
                  "flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors",
                  on ? "text-black" : locked ? "text-muted-foreground" : "text-foreground",
                )}
                style={on ? { backgroundColor: key === "PREORDER" ? "#FF6600" : "#00C853" } : undefined}
              >
                {locked ? <Lock className="size-3.5" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {!canPreorder && access ? (
        <div className="flex gap-2 rounded-xl border border-border bg-muted p-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="space-y-1">
            <p>{access.message ?? "La précommande est réservée aux boutiques vérifiées."}</p>
            {access.block === "SHOP_NOT_VERIFIED" ? (
              <Link href="/shops/kyc" className="font-semibold text-[#00C853]">
                Faire vérifier ma boutique
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-[1.4fr_1fr] gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="offer-price">Prix négocié (unité)</Label>
          <Input
            id="offer-price"
            inputMode="decimal"
            value={negotiated}
            onChange={(event) => setNegotiated(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="offer-qty">Quantité</Label>
          <Input
            id="offer-qty"
            inputMode="numeric"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value.replace(/\D/g, "").slice(0, 3))}
          />
        </div>
      </div>

      {preorder ? (
        <>
          {colors.length > 0 ? (
            <OptionChips label="Couleur" options={colors} value={color} onChange={setColor} />
          ) : null}
          {sizes.length > 0 ? (
            <OptionChips label="Taille" options={sizes} value={size} onChange={setSize} />
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="offer-eta">Disponibilité estimée</Label>
            <Input
              id="offer-eta"
              type="date"
              min={bounds.min}
              max={bounds.max}
              value={eta}
              onChange={(event) => setEta(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Affichée au client comme une estimation, jamais comme une garantie.
            </p>
          </div>
        </>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="offer-shipping">Livraison (facultatif)</Label>
          <Input
            id="offer-shipping"
            inputMode="decimal"
            value={shipping}
            onChange={(event) => setShipping(event.target.value)}
          />
        </div>
      )}

      <div className="grid gap-1.5">
        <Label>Offre valable</Label>
        <div className="flex flex-wrap gap-2">
          {EXPIRY_CHOICES.map((choice) => {
            const on = expiresHours === choice.hours;
            return (
              <button
                key={choice.hours}
                type="button"
                aria-pressed={on}
                onClick={() => setExpiresHours(choice.hours)}
                className={cn(
                  "h-8 cursor-pointer rounded-full border px-3 text-xs font-medium",
                  on ? "border-[#00C853] text-[#00C853]" : "border-border text-foreground",
                )}
              >
                {choice.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="offer-note">Message au client</Label>
        <Textarea
          id="offer-note"
          value={note}
          maxLength={1000}
          placeholder="Facultatif"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>

      {preview ? (
        <div className="space-y-1 rounded-xl border-2 p-3 text-sm" style={{ borderColor: accent }}>
          <PreviewLine
            label="Réduction"
            value={`–${formatMoney(preview.unitDiscountCents, currency)} / unité (${preview.discountPercent} %)`}
          />
          {preorder ? (
            <>
              <PreviewLine label="Payé maintenant" value={formatMoney(preview.productCents, currency)} strong />
              <PreviewLine label="Livraison" value="calculée quand le colis est prêt" />
            </>
          ) : (
            <PreviewLine label="Total client" value={formatMoney(preview.totalCents, currency)} strong />
          )}
        </div>
      ) : null}

      <div className="rounded-xl border border-border p-3">
        <p className="text-sm font-semibold">
          {preorder ? "Consignes · précommande ShopDeal" : "Consignes · ShopDeal"}
        </p>
        <ul className="mt-1.5 space-y-1">
          {RULES[mode].map((rule) => (
            <li key={rule} className="flex gap-2 text-xs text-muted-foreground">
              <span style={{ color: accent }} aria-hidden>
                •
              </span>
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      </div>

      {error ? (
        <p className="text-sm text-red-500" role="alert">
          {error}
        </p>
      ) : missing ? (
        <p className="text-xs text-muted-foreground">{missing}</p>
      ) : null}

      <Button
        type="submit"
        disabled={busy || Boolean(missing)}
        className="h-11 w-full font-semibold text-black"
        style={{ backgroundColor: accent }}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" />
        ) : preorder ? (
          "Envoyer la précommande"
        ) : (
          "Envoyer l’offre"
        )}
      </Button>
    </form>
  );
}

function OptionChips({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string | null;
  onChange: (next: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>
        {label} <span className="text-red-500">*</span>
      </Label>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((option) => {
          const on = value === option;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(option)}
              className={cn(
                "h-8 cursor-pointer rounded-full border px-3 text-xs font-medium",
                on ? "border-[#FF6600] bg-[#FF6600]/15 text-foreground" : "border-border text-foreground",
              )}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PreviewLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("text-right", strong && "text-base font-bold")}>{value}</span>
    </div>
  );
}
