"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { CourierDetail } from "@/components/shop-users/courier-detail";
import { CustomerDetail } from "@/components/shop-users/customer-detail";
import { Detail } from "@/components/shop-users/detail";
import { PartnerDetail } from "@/components/shop-users/partner-detail";
import { SellerDetail } from "@/components/shop-users/seller-detail";
import { PeoplePage } from "@/components/shop-users/ui";
import { CATEGORIES, shopUsersApi } from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { notFound, useParams } from "next/navigation";

/** Fiche d'un vendeur, client, livreur ou partenaire, vue par la boutique. */
export default function ShopPersonPage() {
  const params = useParams<{ shopId: string; kind: string; id: string }>();
  const { shopId, id } = params;
  const kind = CATEGORIES.find((category) => category === params.kind);
  usePageBack({ fallbackHref: kind ? `/shops/users/${shopId}/${kind}` : "/shops/users" });
  const { session } = useRequireSession();
  if (!kind) notFound();
  if (!session) return <PageLoader />;

  const key = `${shopId}:${kind}:${id}`;
  return (
    <PeoplePage>
      {kind === "sellers" ? (
        <Detail id={key} load={() => shopUsersApi.seller(shopId, id)}>
          {(seller) => <SellerDetail seller={seller} />}
        </Detail>
      ) : kind === "customers" ? (
        <Detail id={key} load={() => shopUsersApi.customer(shopId, id)}>
          {(customer, reload) => (
            <CustomerDetail shopId={shopId} customer={customer} reload={reload} />
          )}
        </Detail>
      ) : kind === "couriers" ? (
        <Detail id={key} load={() => shopUsersApi.courier(shopId, id)}>
          {(courier, reload) => <CourierDetail courier={courier} reload={reload} />}
        </Detail>
      ) : (
        <Detail id={key} load={() => shopUsersApi.partner(shopId, id)}>
          {(partner) => <PartnerDetail partner={partner} shopId={shopId} />}
        </Detail>
      )}
    </PeoplePage>
  );
}
