"use client";

import { Detail } from "@/components/shop-users/detail";
import { PartnerDetail } from "@/components/shop-users/partner-detail";
import { PartnerWorkspace } from "@/components/shop-users/partner-workspace";
import { PeoplePage } from "@/components/shop-users/ui";
import { partnersApi } from "@/lib/shop-users-client";

/** Partenaire que je gère : espace de travail, ou fiche complète (équipe Kuetu Shop). */
export function ManagedPartner({ id }: { id: string }) {
  return (
    <PeoplePage>
      <Detail id={id} load={() => partnersApi.detail(id)}>
        {({ partner, zones, role }, reload) => {
          const manage = { platform: role === "platform", zones, reload };
          return role === "partner" ? (
            <PartnerWorkspace partner={partner} manage={manage} />
          ) : (
            <PartnerDetail partner={partner} manage={manage} />
          );
        }}
      </Detail>
    </PeoplePage>
  );
}
