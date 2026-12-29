"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { ManagedPartner } from "@/components/shop-users/managed-partner";
import { useRequireSession } from "@/lib/use-require-session";
import { useParams } from "next/navigation";

/** Fiche d'un partenaire (équipe Kwetu Shop et ses responsables). */
export default function PartnerPage() {
  const { id } = useParams<{ id: string }>();
  usePageBack({ fallbackHref: "/partner" });
  const { session } = useRequireSession();
  return session ? <ManagedPartner id={id} /> : <PageLoader />;
}
