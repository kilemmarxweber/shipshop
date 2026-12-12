import Link from "next/link";

import { LegalDocPage, legalMetadata } from "@/components/legal-doc-page";

export const metadata = legalMetadata("confidentialite");

export default function PrivacyPage() {
  return (
    <LegalDocPage
      slug="confidentialite"
      action={
        <Link
          href="/legal/suppression-donnees"
          className="inline-block text-sm font-semibold text-primary underline underline-offset-4"
        >
          Supprimer mon compte et mes données
        </Link>
      }
    />
  );
}
