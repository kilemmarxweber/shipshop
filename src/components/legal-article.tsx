import Link from "next/link";
import type { ReactNode } from "react";
import {
  LEGAL_DOCS,
  formatLegalDate,
  type LegalSection,
  type LegalSlug,
} from "@/lib/legal/content";
import { LegalBodyLine } from "@/components/legal-body-line";

export function LegalArticle({
  title,
  intro,
  action,
  sections,
  version,
  updatedAt,
  related = [],
}: {
  title: string;
  intro?: string;
  /** Bouton ou lien principal, affiché sous l’introduction. */
  action?: ReactNode;
  sections: LegalSection[];
  version?: string;
  /** AAAA-MM-JJ */
  updatedAt?: string;
  /** Autres documents proposés en bas de page. */
  related?: LegalSlug[];
}) {
  return (
    <article className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8 pb-24">
      <p className="text-xs font-semibold text-muted-foreground">
        <Link href="/profile" className="hover:text-primary">
          Profil
        </Link>
        {" · "}
        <Link href="/legal" className="hover:text-primary">
          Conditions et politiques
        </Link>
      </p>
      <h1 className="font-heading text-2xl font-extrabold">{title}</h1>
      {version || updatedAt ? (
        <p className="-mt-4 text-xs font-semibold text-muted-foreground">
          {version ? `Version ${version}` : null}
          {version && updatedAt ? " · " : null}
          {updatedAt ? `mise à jour le ${formatLegalDate(updatedAt)}` : null}
        </p>
      ) : null}
      {intro ? <p className="text-sm leading-relaxed text-muted-foreground">{intro}</p> : null}
      {action}
      {sections.map((section) => (
        <section key={section.title} className="space-y-2">
          <h2 className="font-heading text-base font-bold">{section.title}</h2>
          {section.body.map((line, i) => (
            <LegalBodyLine key={`${i}-${line.slice(0, 32)}`} line={line} />
          ))}
        </section>
      ))}
      {related.length ? (
        <nav aria-label="Autres documents" className="space-y-2 border-t border-border pt-6">
          <h2 className="font-heading text-base font-bold">Autres documents</h2>
          <ul className="flex flex-wrap gap-2">
            {related.map((slug) => (
              <li key={slug}>
                <Link
                  href={`/legal/${slug}`}
                  className="inline-flex min-h-9 items-center rounded-xl border border-border px-3 text-sm font-semibold hover:border-primary hover:text-primary"
                >
                  {LEGAL_DOCS[slug].label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </article>
  );
}
