"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PeopleList } from "@/components/shop-users/people-list";
import { CourierRow, CustomerRow, PartnerRow, SellerRow } from "@/components/shop-users/rows";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  shopUsersApi,
  type Courier,
  type Customer,
  type Partner,
  type PeopleCategory,
  type Seller,
} from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { notFound, useParams } from "next/navigation";

const COPY: Record<
  PeopleCategory,
  { subtitle: string; search: string; empty: string; emptyBody: string }
> = {
  sellers: {
    subtitle: "Le propriétaire et ceux qui vendent avec la boutique.",
    search: "Rechercher un vendeur",
    empty: "Aucun vendeur",
    emptyBody: "Le propriétaire de la boutique apparaît ici.",
  },
  customers: {
    subtitle: "Ceux qui ont commandé ou précommandé chez vous.",
    search: "Nom, téléphone ou e-mail",
    empty: "Pas encore de client",
    emptyBody: "Vos acheteurs apparaîtront ici après leur première commande.",
  },
  couriers: {
    subtitle: "Ceux qui sont affectés à la boutique ou ont livré ses commandes.",
    search: "Nom, téléphone ou e-mail",
    empty: "Aucun livreur",
    emptyBody: "Les livreurs apparaissent dès qu’ils livrent une de vos commandes.",
  },
  partners: {
    subtitle: "Sociétés de livraison dont les livreurs travaillent pour vous.",
    search: "Nom, responsable ou zone",
    empty: "Aucun partenaire",
    emptyBody: "Un partenaire apparaît quand l’un de ses livreurs travaille pour votre boutique.",
  },
};

/** Liste d'une catégorie d'utilisateurs de la boutique. */
export default function ShopPeopleListPage() {
  const params = useParams<{ shopId: string; kind: string }>();
  const kind = CATEGORIES.find((category) => category === params.kind);
  usePageBack({ fallbackHref: "/shops/users" });
  const { session } = useRequireSession();
  if (!kind) notFound();
  if (!session) return <PageLoader />;

  const { shopId } = params;
  const copy = COPY[kind];
  return (
    <PeopleList<Seller | Customer | Courier | Partner>
      listKey={`${session.user.id}:${shopId}:${kind}`}
      title={CATEGORY_LABEL[kind]}
      subtitle={copy.subtitle}
      fetchPage={(filters, page) => shopUsersApi.list(kind, shopId, filters, page)}
      searchPlaceholder={copy.search}
      emptyTitle={copy.empty}
      emptyBody={copy.emptyBody}
      kindFilter={kind === "couriers"}
      filterable={kind !== "sellers"}
      renderItem={(item) => {
        const href = `/shops/users/${shopId}/${kind}/${item.id}`;
        if (kind === "sellers") return <SellerRow seller={item as Seller} href={href} />;
        if (kind === "customers") return <CustomerRow customer={item as Customer} href={href} />;
        if (kind === "couriers") return <CourierRow courier={item as Courier} href={href} />;
        return <PartnerRow partner={item as Partner} href={href} />;
      }}
    />
  );
}
