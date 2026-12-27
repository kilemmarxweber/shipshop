import type { Metadata } from "next";

import { prisma, withDbRetry } from "@/lib/prisma";
import { excerpt, MISSING_METADATA, pageMetadata, SITE_NAME } from "@/lib/seo";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { slug },
      select: { name: true, description: true, logoUrl: true, isActive: true },
    }),
  ).catch(() => undefined);
  if (shop === null) return MISSING_METADATA;
  if (!shop) return {};
  if (!shop.isActive) return MISSING_METADATA;

  return pageMetadata({
    title: `${shop.name} — boutique · ${SITE_NAME}`,
    description: excerpt(shop.description || `Les articles de ${shop.name} sur ${SITE_NAME}.`),
    path: `/shop/${slug}`,
    image: shop.logoUrl,
  });
}

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return children;
}
