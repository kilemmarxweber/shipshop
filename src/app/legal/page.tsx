import type { Metadata } from "next";
import Link from "next/link";

import {
  HELP_SLUGS,
  LEGAL_DOCS,
  POLICY_SLUGS,
  formatLegalDate,
  type LegalSlug,
} from "@/lib/legal/content";

export const metadata: Metadata = {
  title: "Conditions et politiques · ShipShop",
  description:
    "CGU, politique d’utilisation, confidentialité, politique vendeur, mentions légales et lexique de ShipShop.",
};

function DocList({ title, slugs }: { title: string; slugs: LegalSlug[] }) {
  return (
    <section className="space-y-2">
      <h2 className="font-heading text-base font-bold">{title}</h2>
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {slugs.map((slug) => {
          const doc = LEGAL_DOCS[slug];
          return (
            <li key={slug}>
              <Link
                href={`/legal/${slug}`}
                className="flex min-h-14 flex-col justify-center px-4 py-2 hover:text-primary"
              >
                <span className="text-sm font-semibold">{doc.label}</span>
                <span className="text-xs text-muted-foreground">
                  Mis à jour le {formatLegalDate(doc.updatedAt)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function LegalIndexPage() {
  return (
    <article className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8 pb-24">
      <p className="text-xs font-semibold text-muted-foreground">
        <Link href="/profile" className="hover:text-primary">
          Profil
        </Link>
      </p>
      <h1 className="font-heading text-2xl font-extrabold">
        Conditions et politiques
      </h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Les règles de ShipShop, ce que nous faisons de tes données, et les mots
        de l’app expliqués simplement. La version française fait foi.
      </p>
      <DocList title="Documents" slugs={POLICY_SLUGS} />
      <DocList title="Comprendre ShipShop" slugs={HELP_SLUGS} />
      <Link
        href="/legal/suppression-donnees"
        className="inline-block text-sm font-semibold text-primary underline underline-offset-4"
      >
        Supprimer mon compte et mes données
      </Link>
    </article>
  );
}
