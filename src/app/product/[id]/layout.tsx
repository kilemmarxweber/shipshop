import type { Metadata } from "next";

import { parseCurrency } from "@/lib/money";
import { isShopOpen, TYPE_ACTIVE } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";
import { excerpt, MISSING_METADATA, pageMetadata, shareImage, SITE_NAME } from "@/lib/seo";
import { formatMoney } from "@/lib/utils";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const product = await withDbRetry(() =>
    prisma.product.findUnique({
      where: { id },
      select: {
        title: true,
        description: true,
        priceCents: true,
        currency: true,
        images: true,
        status: true,
        shop: { select: { name: true, isActive: true, businessType: TYPE_ACTIVE } },
      },
    }),
  ).catch(() => undefined);
  if (product === null) return MISSING_METADATA;
  // Base indisponible : les titres du site suffisent.
  if (!product) return {};
  // Brouillon, article masqué ou boutique fermée : rien de son contenu ne sort.
  const listed = product.status === "ACTIVE" || product.status === "SOLD";
  if (!isShopOpen(product.shop)) return MISSING_METADATA;
  if (!listed) return { robots: { index: false } };

  const price = formatMoney(product.priceCents, parseCurrency(product.currency));
  return pageMetadata({
    title: `${excerpt(product.title, 70)} — ${product.shop.name} · ${SITE_NAME}`,
    description: excerpt(`${price} · ${product.description || `En vente chez ${product.shop.name} sur ${SITE_NAME}.`}`),
    path: `/product/${id}`,
    image: shareImage(product.images),
  });
}

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return children;
}
