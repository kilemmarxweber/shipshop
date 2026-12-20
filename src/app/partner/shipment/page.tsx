"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PartnerShipment } from "@/components/shipments/partner-shipment";
import { useRequireSession } from "@/lib/use-require-session";

/** Même adresse que dans l'app : les notifications y mènent directement. */
function Page() {
  usePageBack({ fallbackHref: "/partner" });
  const { session } = useRequireSession();
  const id = useSearchParams().get("id");
  if (!session) return <PageLoader />;
  return id ? (
    <PartnerShipment key={id} id={id} />
  ) : (
    <p className="px-4 py-12 text-center text-sm text-muted-foreground">Ce lien est incomplet. Ouvrez le colis depuis votre espace.</p>
  );
}

export default function PartnerShipmentPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Page />
    </Suspense>
  );
}
