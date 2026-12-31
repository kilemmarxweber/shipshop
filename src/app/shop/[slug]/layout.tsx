import type { Metadata } from "next";
import { cache, Suspense } from "react";

import { ShopLoadingProvider } from "@/components/shop-loading";
import { loadingShop, shopNoun } from "@/lib/business/shop-words";
import { isShopOpen } from "@/lib/shop-open";
import { prisma, withDbRetry } from "@/lib/prisma";
import { excerpt, MISSING_METADATA, pageMetadata, SITE_NAME } from "@/lib/seo";

type Params = Promise<{ slug: string }>;

/** `null` : pas de boutique ; `undefined` : base injoignable. */
const readShop = cache((slug: string) =>
  withDbRetry(() =>
    prisma.shop.findFirst({
      where: { slug },
      select: {
        name: true,
        description: true,
        logoUrl: true,
        isActive: true,
        businessType: { select: { id: true, label: true, isActive: true } },
      },
    }),
  ).catch(() => undefined),
);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const shop = await readShop(slug);
  if (shop === null) return MISSING_METADATA;
  if (!shop) return {};
  if (!isShopOpen(shop)) return MISSING_METADATA;

  return pageMetadata({
    title: `${shop.name} — ${shopNoun(shop.businessType).one} · ${SITE_NAME}`,
    description: excerpt(shop.description || `Les articles de ${shop.name} sur ${SITE_NAME}.`),
    path: `/shop/${slug}`,
    image: shop.logoUrl,
  });
}

async function LoadingText({ params }: { params: Params }) {
  const { slug } = await params;
  const shop = await readShop(slug);
  return loadingShop(shop?.businessType);
}

export default function ShopLayout({ children, params }: { children: React.ReactNode; params: Params }) {
  const text = (
    <Suspense fallback={loadingShop()}>
      <LoadingText params={params} />
    </Suspense>
  );
  return <ShopLoadingProvider text={text}>{children}</ShopLoadingProvider>;
}
