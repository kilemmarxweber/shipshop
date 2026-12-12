import type { Metadata } from "next";
import type { ReactNode } from "react";

import { LegalArticle } from "@/components/legal-article";
import {
  HELP_SLUGS,
  LEGAL_DOCS,
  POLICY_SLUGS,
  type LegalSlug,
} from "@/lib/legal/content";

/** Un document de src/lib/legal/content.ts (généré depuis docs/*.md). */
export function LegalDocPage({
  slug,
  action,
}: {
  slug: LegalSlug;
  action?: ReactNode;
}) {
  const doc = LEGAL_DOCS[slug];
  const related: LegalSlug[] = HELP_SLUGS.includes(slug)
    ? [...HELP_SLUGS, "cgu"]
    : [...POLICY_SLUGS, "lexique"];
  return (
    <LegalArticle
      title={doc.title}
      intro={doc.intro}
      action={action}
      sections={doc.sections}
      version={doc.version}
      updatedAt={doc.updatedAt}
      related={related.filter((s) => s !== slug)}
    />
  );
}

export function legalMetadata(slug: LegalSlug): Metadata {
  const doc = LEGAL_DOCS[slug];
  return {
    title: `${doc.title} · ShipShop`,
    description: doc.intro.slice(0, 160),
  };
}
