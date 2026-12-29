/**
 * Reçu de commande A4 (port de `ShipShop/src/receipt.ts`) : vert Kwetu Shop,
 * article, mode, livreur, commune, montants, tampon « colis reçu ».
 * Seule la commune figure (pas l'adresse) : le reçu peut être partagé.
 */
import { mediaCoverUrl } from "@/lib/media";
import { variantLabel } from "@/lib/cart-variant";
import { escapeHtml } from "@/lib/export-doc";
import { formatMoney } from "@/lib/money";

export type ReceiptLocale = "fr" | "en" | "pt";

const BRAND = { green: "#00C853", greenDeep: "#00855A" } as const;

export type ReceiptData = {
  ref: string;
  shopName: string;
  productTitle: string;
  productImage: string | null;
  mode: "DELIVERY" | "PICKUP";
  productCents: number;
  shippingCents: number;
  totalCents: number;
  confirmedAt: string | null;
  courierName: string | null;
  place: string | null;
};

type ReceiptOrder = {
  optionColor?: string | null;
  optionSize?: string | null;
  id: string;
  fulfillmentType: "DELIVERY" | "PICKUP";
  productCents: number;
  shippingCents: number;
  totalCents: number;
  amountCents: number;
  deliveryCommune: string | null;
  escrowReleasedAt?: string | null;
  product: { title: string; images: string[] };
  shop: { name: string };
  courier: { name: string } | null;
  pickupReceipt: { redeemedAt: string | null } | null;
};

const TEXT: Record<
  ReceiptLocale,
  {
    intl: string;
    mode: string;
    pickup: string;
    delivery: string;
    courier: string;
    place: string;
    receivedAt: string;
    item: string;
    shipping: string;
    total: string;
    titlePickup: string;
    titleDelivery: string;
    order: string;
    stamp: string;
    foot1: string;
    foot2: string;
  }
> = {
  fr: {
    intl: "fr-FR",
    mode: "Mode",
    pickup: "Retrait en boutique",
    delivery: "Livraison à domicile",
    courier: "Livreur",
    place: "Commune",
    receivedAt: "Reçu le",
    item: "Article",
    shipping: "Livraison",
    total: "Total payé",
    titlePickup: "Reçu de retrait",
    titleDelivery: "Reçu de livraison",
    order: "Commande",
    stamp: "✓ Colis reçu et confirmé par le client · Paiement versé à la boutique",
    foot1: "Paiement protégé par Kwetu Shop : l’argent reste bloqué jusqu’à la confirmation du client.",
    foot2: "Document généré depuis Kwetu Shop.",
  },
  en: {
    intl: "en-GB",
    mode: "Method",
    pickup: "In-store pickup",
    delivery: "Home delivery",
    courier: "Courier",
    place: "Area",
    receivedAt: "Received on",
    item: "Item",
    shipping: "Delivery",
    total: "Total paid",
    titlePickup: "Pickup receipt",
    titleDelivery: "Delivery receipt",
    order: "Order",
    stamp: "✓ Parcel received and confirmed by the customer · Payment released to the shop",
    foot1: "Payment protected by Kwetu Shop: the money stays on hold until the customer confirms.",
    foot2: "Document generated from Kwetu Shop.",
  },
  pt: {
    intl: "pt-PT",
    mode: "Modo",
    pickup: "Levantamento na loja",
    delivery: "Entrega ao domicílio",
    courier: "Estafeta",
    place: "Comuna",
    receivedAt: "Recebido em",
    item: "Artigo",
    shipping: "Entrega",
    total: "Total pago",
    titlePickup: "Recibo de levantamento",
    titleDelivery: "Recibo de entrega",
    order: "Encomenda",
    stamp: "✓ Encomenda recebida e confirmada pelo cliente · Pagamento entregue à loja",
    foot1: "Pagamento protegido pela Kwetu Shop: o dinheiro fica retido até à confirmação do cliente.",
    foot2: "Documento gerado a partir da Kwetu Shop.",
  },
};

export function orderRef(orderId: string) {
  return orderId.slice(-6).toUpperCase();
}

/** Reçu disponible une fois la remise confirmée (code / QR) ou le paiement versé. */
export function receiptAvailable(order: ReceiptOrder & { status: string }) {
  return Boolean(
    order.pickupReceipt?.redeemedAt ||
      order.escrowReleasedAt ||
      order.status === "DELIVERED" ||
      order.status === "PICKED_UP",
  );
}

export function receiptFromOrder(order: ReceiptOrder): ReceiptData {
  const shipping = order.shippingCents ?? 0;
  const total = order.totalCents || order.amountCents || (order.productCents ?? 0) + shipping;
  const product = order.productCents || Math.max(0, total - shipping);
  return {
    ref: orderRef(order.id),
    shopName: order.shop.name,
    productTitle: [order.product.title, variantLabel(order)].filter(Boolean).join(" · "),
    productImage: mediaCoverUrl(order.product.images),
    mode: order.fulfillmentType === "PICKUP" ? "PICKUP" : "DELIVERY",
    productCents: product,
    shippingCents: shipping,
    totalCents: total,
    confirmedAt: order.pickupReceipt?.redeemedAt ?? order.escrowReleasedAt ?? null,
    courierName: order.courier?.name?.trim() || null,
    place: order.deliveryCommune?.trim() || null,
  };
}

function receiptDate(value: string | null, intl: string) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(intl, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function receiptTitle(data: ReceiptData, locale: ReceiptLocale = "fr") {
  const text = TEXT[locale];
  return data.mode === "PICKUP" ? text.titlePickup : text.titleDelivery;
}

function absolute(url: string | null, origin: string) {
  if (!url) return null;
  if (/^(https?:|data:)/.test(url)) return url;
  return `${origin}${url.startsWith("/") ? url : `/${url}`}`;
}

/** Reçu A4 (794 × 1123 px CSS) : aperçu en iframe, PDF ou image. */
export function receiptHtml(data: ReceiptData, locale: ReceiptLocale, origin: string) {
  const text = TEXT[locale] ?? TEXT.fr;
  const row = (label: string, value: string) =>
    `<tr><td class="l">${escapeHtml(label)}</td><td class="v">${escapeHtml(value)}</td></tr>`;
  const rows = [row(text.mode, data.mode === "PICKUP" ? text.pickup : text.delivery)];
  if (data.mode === "DELIVERY" && data.courierName) rows.push(row(text.courier, data.courierName));
  if (data.mode === "DELIVERY" && data.place) rows.push(row(text.place, data.place));
  rows.push(row(text.receivedAt, receiptDate(data.confirmedAt, text.intl)));
  const lines = [row(text.item, formatMoney(data.productCents))];
  if (data.mode === "DELIVERY") lines.push(row(text.shipping, formatMoney(data.shippingCents)));
  const image = absolute(data.productImage, origin);

  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"/>
<title>${escapeHtml(receiptTitle(data, locale))} #${escapeHtml(data.ref)}</title>
<style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { width: 794px; }
body { min-height: 1123px; font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #EEF5F1; padding: 64px 72px; color: #0B2A1E; -webkit-text-size-adjust: 100%; }
.card { background: #fff; border-radius: 22px; overflow: hidden; }
.head { background: ${BRAND.greenDeep}; background-image: linear-gradient(135deg, ${BRAND.green}, ${BRAND.greenDeep}); color: #fff; padding: 30px 32px; display: flex; align-items: center; }
.check { width: 60px; height: 60px; border-radius: 50%; background: #fff; display: flex; align-items: center; justify-content: center; flex: none; margin-right: 18px; }
.brand { font-size: 14px; font-weight: 800; letter-spacing: 2px; opacity: .9; }
.title { font-size: 30px; font-weight: 900; margin-top: 2px; }
.ref { font-size: 14px; opacity: .9; margin-top: 4px; }
.body { padding: 28px 32px 32px; }
.product { display: flex; align-items: center; padding-bottom: 20px; border-bottom: 1px dashed #CFE3D8; }
.product img { width: 72px; height: 72px; border-radius: 14px; object-fit: cover; margin-right: 16px; flex: none; }
.product .t { font-size: 18px; font-weight: 800; }
.product .s { font-size: 14px; color: #4A5A52; margin-top: 3px; }
table { width: 100%; border-collapse: collapse; margin-top: 16px; }
td { padding: 8px 0; font-size: 15px; vertical-align: top; }
td.l { color: #5B6B63; width: 38%; }
td.v { text-align: right; font-weight: 700; }
.sep { border-top: 1px dashed #CFE3D8; margin-top: 14px; }
.total { display: flex; justify-content: space-between; align-items: baseline; margin-top: 16px; }
.total .l { font-size: 17px; font-weight: 800; }
.total .v { font-size: 28px; font-weight: 900; color: ${BRAND.greenDeep}; }
.stamp { margin-top: 26px; border: 2px solid ${BRAND.green}; color: ${BRAND.greenDeep}; border-radius: 14px; padding: 14px 16px; font-size: 14px; font-weight: 800; text-align: center; }
.foot { text-align: center; color: #5B6B63; font-size: 12px; margin-top: 20px; line-height: 1.5; }
</style></head><body data-export-root><div class="card">
<div class="head"><div class="check"><svg viewBox="0 0 24 24" width="34" height="34"><path fill="${BRAND.green}" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></div>
<div><div class="brand">KWETU SHOP</div><div class="title">${escapeHtml(receiptTitle(data, locale))}</div><div class="ref">${escapeHtml(text.order)} #${escapeHtml(data.ref)}</div></div></div>
<div class="body">
<div class="product">${image ? `<img src="${escapeHtml(image)}" alt=""/>` : ""}<div><div class="t">${escapeHtml(data.productTitle)}</div><div class="s">${escapeHtml(data.shopName)}</div></div></div>
<table>${rows.join("")}</table>
<div class="sep"></div>
<table>${lines.join("")}</table>
<div class="total"><span class="l">${escapeHtml(text.total)}</span><span class="v">${escapeHtml(formatMoney(data.totalCents))}</span></div>
<div class="stamp">${escapeHtml(text.stamp)}</div>
<div class="foot">${escapeHtml(text.foot1)}<br/>${escapeHtml(text.foot2)}</div>
</div></div></body></html>`;
}
