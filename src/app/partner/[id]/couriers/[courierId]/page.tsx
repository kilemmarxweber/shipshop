"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { CourierDetail } from "@/components/shop-users/courier-detail";
import { Detail } from "@/components/shop-users/detail";
import { PeoplePage } from "@/components/shop-users/ui";
import { partnersApi } from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { useParams } from "next/navigation";

/** Fiche d'un livreur du partenaire, avec les actions de gestion. */
export default function PartnerCourierPage() {
  const { id, courierId } = useParams<{ id: string; courierId: string }>();
  usePageBack({ fallbackHref: `/partner/${id}` });
  const { session } = useRequireSession();
  if (!session) return <PageLoader />;
  return (
    <PeoplePage>
      <Detail id={`${id}:${courierId}`} load={() => partnersApi.courier(id, courierId)}>
        {({ courier, role }, reload) => (
          <CourierDetail
            courier={courier}
            partnerId={id}
            fleet={role === "partner"}
            reload={reload}
          />
        )}
      </Detail>
    </PeoplePage>
  );
}
