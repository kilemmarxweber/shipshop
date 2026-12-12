import { notFound } from "next/navigation";

import { LegalDocPage, legalMetadata } from "@/components/legal-doc-page";
import { LEGAL_SLUGS, isLegalSlug } from "@/lib/legal/content";

/** cgu et confidentialite ont leur propre page (même rendu). */
const OWN_PAGE = new Set(["cgu", "confidentialite"]);

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return LEGAL_SLUGS.filter((slug) => !OWN_PAGE.has(slug)).map((slug) => ({
    slug,
  }));
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  return isLegalSlug(slug) ? legalMetadata(slug) : {};
}

export default async function LegalSlugPage({ params }: Props) {
  const { slug } = await params;
  if (!isLegalSlug(slug)) notFound();
  return <LegalDocPage slug={slug} />;
}
