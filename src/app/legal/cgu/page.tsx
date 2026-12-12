import { LegalDocPage, legalMetadata } from "@/components/legal-doc-page";

export const metadata = legalMetadata("cgu");

export default function TermsPage() {
  return <LegalDocPage slug="cgu" />;
}
