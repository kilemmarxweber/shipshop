import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

import { LegalArticle } from "@/components/legal-article";
import { PageLoader } from "@/components/page-loader";
import {
  HELP_SLUGS,
  LEGAL_DOCS,
  POLICY_SLUGS,
  type LegalDoc,
  type LegalSlug,
} from "@/lib/legal/content";
import { currentLegalDoc } from "@/lib/legal/current";
import { hasRates } from "@/lib/legal/rates";

type Props = { slug: LegalSlug; action?: ReactNode };

/**
 * Un document de src/lib/legal/content.ts (généré depuis docs/*.md). Ceux qui
 * citent un taux sont lus à chaque visite, avec les réglages admin du moment.
 */
export function LegalDocPage({ slug, action }: Props) {
  if (!hasRates(slug)) return <DocArticle doc={LEGAL_DOCS[slug]} action={action} />;
  return (
    <Suspense fallback={<PageLoader />}>
      <CurrentDoc slug={slug} action={action} />
    </Suspense>
  );
}

async function CurrentDoc({ slug, action }: Props) {
  await connection();
  return <DocArticle doc={await currentLegalDoc(slug)} action={action} />;
}

function DocArticle({ doc, action }: { doc: LegalDoc; action?: ReactNode }) {
  const slug = doc.slug;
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
    title: `${doc.title} · Kwetu Shop`,
    description: doc.intro.slice(0, 160),
  };
}
