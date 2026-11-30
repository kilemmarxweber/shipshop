import { shipConnectFlags } from "@/lib/shipconnect/flags";
import {
  centsFromMajor,
  normalizeExternalProduct,
} from "@/lib/shipconnect/normalize";
import type {
  CommerceConnector,
  ExternalShopSummary,
  NormalizedExternalProduct,
} from "@/lib/shipconnect/types";

/**
 * TikTok Shop Partner API connector.
 * Real HTTP calls only when SHIPCONNECT_TIKTOK_SHOP_ENABLED=1 and Partner credentials exist.
 * Endpoint hosts vary by market — keep base URL configurable.
 */
function shopApiBase() {
  return (
    process.env.TIKTOK_SHOP_API_BASE?.trim() ||
    "https://open-api.tiktokglobalshop.com"
  );
}

async function shopFetch<T>(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  const appKey = process.env.TIKTOK_SHOP_APP_KEY?.trim();
  if (!appKey) throw new Error("TIKTOK_SHOP_APP_KEY manquant");
  const url = new URL(`${shopApiBase()}${path}`);
  url.searchParams.set("app_key", appKey);
  url.searchParams.set("access_token", accessToken);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.toString(), {
    headers: { "Content-Type": "application/json" },
  });
  const data = (await res.json()) as T & {
    code?: number;
    message?: string;
  };
  if (!res.ok || (typeof data.code === "number" && data.code !== 0)) {
    throw new Error(data.message ?? `TikTok Shop API error ${res.status}`);
  }
  return data;
}

function mapProduct(raw: Record<string, unknown>): NormalizedExternalProduct {
  const skus = Array.isArray(raw.skus) ? raw.skus : [];
  const firstSku = skus[0] as Record<string, unknown> | undefined;
  const priceObj = (firstSku?.price ?? raw.price) as
    | { sale_price?: string; currency?: string }
    | undefined;
  const images = Array.isArray(raw.main_images)
    ? (raw.main_images as { url_list?: string[] }[])
        .flatMap((img) => img.url_list ?? [])
        .filter(Boolean)
    : [];

  return normalizeExternalProduct({
    externalId: String(raw.id ?? raw.product_id ?? ""),
    sku: typeof firstSku?.seller_sku === "string" ? firstSku.seller_sku : null,
    title: String(raw.title ?? raw.product_name ?? "Produit TikTok Shop"),
    description:
      typeof raw.description === "string" ? raw.description : null,
    priceCents: priceObj?.sale_price
      ? centsFromMajor(priceObj.sale_price)
      : null,
    currency: priceObj?.currency ?? "USD",
    images,
    colors: [],
    sizes: [],
    quantity:
      typeof firstSku?.stock_infos === "object"
        ? null
        : typeof firstSku?.available_stock === "number"
          ? firstSku.available_stock
          : null,
    status: typeof raw.status === "string" ? raw.status : null,
    variants: skus,
    raw,
  });
}

export const tiktokShopConnector: CommerceConnector = {
  platform: "TIKTOK_SHOP",
  isEnabled: () => shipConnectFlags().tiktokShop,

  async listShops(accessToken): Promise<ExternalShopSummary[]> {
    const data = await shopFetch<{
      data?: { shops?: { id: string; name: string; currency?: string }[] };
    }>("/authorization/202309/shops", accessToken);
    return (data.data?.shops ?? []).map((s) => ({
      externalId: s.id,
      name: s.name,
      currency: s.currency ?? null,
    }));
  },

  async listProducts(accessToken, opts) {
    const params: Record<string, string> = { page_size: "50" };
    if (opts.cursor) params.page_token = opts.cursor;
    if (opts.shopExternalId) params.shop_id = opts.shopExternalId;
    const data = await shopFetch<{
      data?: {
        products?: Record<string, unknown>[];
        next_page_token?: string;
      };
    }>("/product/202309/products/search", accessToken, params);

    const items = (data.data?.products ?? [])
      .map(mapProduct)
      .filter((p) => p.externalId);
    return {
      items,
      nextCursor: data.data?.next_page_token ?? null,
    };
  },
};
