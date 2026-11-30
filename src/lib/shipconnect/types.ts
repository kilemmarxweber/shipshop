import type { ExternalPlatform } from "@/generated/prisma/client";

export type NormalizedExternalProduct = {
  externalId: string;
  sku?: string | null;
  title: string;
  description?: string | null;
  priceCents?: number | null;
  currency?: string | null;
  images: string[];
  colors: string[];
  sizes: string[];
  quantity?: number | null;
  status?: string | null;
  variants?: unknown;
  raw?: unknown;
};

export type ExternalShopSummary = {
  externalId: string;
  name: string;
  currency?: string | null;
};

export type ExternalCatalogSummary = {
  externalId: string;
  name: string;
  shopExternalId?: string | null;
};

export type ExternalMediaItem = {
  externalId: string;
  title?: string | null;
  thumbnailUrl?: string | null;
  embedUrl?: string | null;
  durationMs?: number | null;
};

export type FieldOwnership = {
  price?: "local" | "remote";
  description?: "local" | "remote";
  images?: "local" | "remote";
  stock?: "local" | "remote";
};

export type CommerceConnector = {
  platform: ExternalPlatform;
  isEnabled: () => boolean;
  listShops: (accessToken: string) => Promise<ExternalShopSummary[]>;
  listCatalogs?: (
    accessToken: string,
    shopExternalId?: string,
  ) => Promise<ExternalCatalogSummary[]>;
  listProducts: (
    accessToken: string,
    opts: { cursor?: string | null; shopExternalId?: string; catalogExternalId?: string },
  ) => Promise<{ items: NormalizedExternalProduct[]; nextCursor: string | null }>;
  getProduct?: (
    accessToken: string,
    externalId: string,
  ) => Promise<NormalizedExternalProduct | null>;
};

export type MediaConnector = {
  platform: ExternalPlatform;
  isEnabled: () => boolean;
  listMedia: (
    accessToken: string,
    opts?: { cursor?: string | null },
  ) => Promise<{ items: ExternalMediaItem[]; nextCursor: string | null }>;
};
