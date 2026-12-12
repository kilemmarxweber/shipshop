import Link from "next/link";

import { LegalDocPage, legalMetadata } from "@/components/legal-doc-page";

export const metadata = legalMetadata("vendeur");

/** Aide vendeur = Politique vendeur, avec accès direct au programme ShipRewards. */
export default function VendorHelpPage() {
  return (
    <LegalDocPage
      slug="vendeur"
      action={
        <Link
          href="/help/vendeur/shiprewards"
          className="inline-flex h-11 items-center rounded-xl bg-primary px-4 text-sm font-bold text-white"
        >
          Programme ShipRewards
        </Link>
      }
    />
  );
}
