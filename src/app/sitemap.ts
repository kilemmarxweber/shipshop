import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { LEGAL_SLUGS } from "@/lib/legal/content";
import { prisma, withDbRetry } from "@/lib/prisma";
import { siteUrl } from "@/lib/seo";
import { OPEN_SHOP } from "@/lib/shop-open";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Lu à la demande : la construction du site n'a pas besoin de la base.
  await connection();
  const base = siteUrl();
  const [products, shops] = await withDbRetry(() =>
    Promise.all([
      prisma.product.findMany({
        where: { status: "ACTIVE", shop: OPEN_SHOP },
        select: { id: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        // Un sitemap accepte 50 000 adresses au plus.
        take: 40_000,
      }),
      prisma.shop.findMany({
        where: OPEN_SHOP,
        select: { slug: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 5_000,
      }),
    ]),
  );
  const pages = ["/", "/discover", "/legal", ...new Set([...LEGAL_SLUGS, "suppression-donnees"].map((slug) => `/legal/${slug}`))];
  return [
    ...pages.map((path) => ({ url: `${base}${path}` })),
    ...shops.map((shop) => ({ url: `${base}/shop/${shop.slug}`, lastModified: shop.updatedAt })),
    ...products.map((product) => ({ url: `${base}/product/${product.id}`, lastModified: product.updatedAt })),
  ];
}
