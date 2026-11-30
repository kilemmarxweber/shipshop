import { shipConnectFlags } from "@/lib/shipconnect/flags";
import {
  centsFromMajor,
  normalizeExternalProduct,
} from "@/lib/shipconnect/normalize";
import type {
  CommerceConnector,
  ExternalCatalogSummary,
  ExternalShopSummary,
  NormalizedExternalProduct,
} from "@/lib/shipconnect/types";

const GRAPH = "https://graph.facebook.com/v21.0";

async function graphGet<T>(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  url.searchParams.set("access_token", accessToken);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.toString());
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok || (data as { error?: unknown }).error) {
    throw new Error(
      (data as { error?: { message?: string } }).error?.message ??
        `Meta Graph error ${res.status}`,
    );
  }
  return data;
}

function mapProduct(raw: Record<string, unknown>): NormalizedExternalProduct {
  const price = raw.price;
  let priceCents: number | null = null;
  let currency = "USD";
  if (typeof price === "string") {
    const [amount, cur] = price.split(" ");
    priceCents = centsFromMajor(amount);
    if (cur) currency = cur;
  } else if (typeof price === "number") {
    priceCents = centsFromMajor(price);
  }

  const imageUrl =
    typeof raw.image_url === "string"
      ? raw.image_url
      : typeof (raw.image_cdn_urls as { first?: string } | undefined)?.first ===
          "string"
        ? (raw.image_cdn_urls as { first: string }).first
        : null;

  return normalizeExternalProduct({
    externalId: String(raw.id ?? raw.retailer_id ?? ""),
    sku: typeof raw.retailer_id === "string" ? raw.retailer_id : null,
    title: String(raw.name ?? raw.title ?? "Produit Meta"),
    description:
      typeof raw.description === "string" ? raw.description : null,
    priceCents,
    currency,
    images: imageUrl ? [imageUrl] : [],
    colors: [],
    sizes: [],
    quantity: null,
    status: typeof raw.availability === "string" ? raw.availability : null,
    raw,
  });
}

export const metaCatalogConnector: CommerceConnector = {
  platform: "FACEBOOK_BUSINESS",
  isEnabled: () => shipConnectFlags().metaCatalog,

  async listShops(accessToken): Promise<ExternalShopSummary[]> {
    const data = await graphGet<{ data?: { id: string; name: string }[] }>(
      "/me/accounts",
      accessToken,
      { fields: "id,name" },
    );
    return (data.data ?? []).map((page) => ({
      externalId: page.id,
      name: page.name,
    }));
  },

  async listCatalogs(accessToken): Promise<ExternalCatalogSummary[]> {
    const data = await graphGet<{
      data?: { id: string; name: string }[];
    }>("/me/owned_product_catalogs", accessToken, { fields: "id,name" });
    return (data.data ?? []).map((c) => ({
      externalId: c.id,
      name: c.name,
    }));
  },

  async listProducts(accessToken, opts) {
    const catalogId = opts.catalogExternalId;
    if (!catalogId) {
      return { items: [], nextCursor: null };
    }
    const params: Record<string, string> = {
      fields: "id,retailer_id,name,description,price,image_url,availability",
      limit: "50",
    };
    if (opts.cursor) params.after = opts.cursor;
    const data = await graphGet<{
      data?: Record<string, unknown>[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(`/${catalogId}/products`, accessToken, params);

    const items = (data.data ?? [])
      .map(mapProduct)
      .filter((p) => p.externalId);
    const nextCursor = data.paging?.cursors?.after ?? null;
    return { items, nextCursor: data.paging?.next ? nextCursor : null };
  },
};
