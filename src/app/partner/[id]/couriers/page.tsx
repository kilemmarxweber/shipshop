"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PeopleList } from "@/components/shop-users/people-list";
import { FleetRow } from "@/components/shop-users/rows";
import { partnersApi, type Courier } from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { useParams } from "next/navigation";

/** Tous les livreurs d'un partenaire, avec recherche et filtres. */
export default function PartnerCouriersPage() {
  const { id } = useParams<{ id: string }>();
  usePageBack({ fallbackHref: `/partner/${id}` });
  const { session } = useRequireSession();
  if (!session) return <PageLoader />;
  return (
    <PeopleList<Courier>
      listKey={`${session.user.id}:partner:${id}`}
      title="Livreurs du partenaire"
      subtitle="Recherchez, filtrez et ouvrez la fiche d’un livreur."
      fetchPage={(filters, page) => partnersApi.couriers(id, filters, page)}
      searchPlaceholder="Nom, téléphone ou e-mail"
      emptyTitle="Aucun livreur"
      emptyBody="Ajoutez vos livreurs depuis la fiche du partenaire."
      kindFilter
      renderItem={(courier) => (
        <FleetRow courier={courier} href={`/partner/${id}/couriers/${courier.id}`} />
      )}
    />
  );
}
