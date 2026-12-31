"use client";

import { AccountBadge } from "@/components/shop-users/rows";
import {
  ActionButton,
  Card,
  ContactRows,
  Hero,
  InfoRow,
  Muted,
  SectionTitle,
  StatGrid,
} from "@/components/shop-users/ui";
import { formatAgo, formatDay, type Seller } from "@/lib/shop-users-client";
import { Calendar, ChartColumn, Receipt, Store, Tag, Tags } from "lucide-react";

export function SellerDetail({ seller }: { seller: Seller }) {
  return (
    <>
      <Hero
        name={seller.name}
        image={seller.image}
        line="Propriétaire du Business"
        badges={<AccountBadge suspended={seller.suspended} />}
      />
      <SectionTitle label="Informations" />
      <Card>
        <ContactRows phone={seller.phone} email={seller.email} />
        <InfoRow icon={Calendar} label="Inscrit sur Kuetu Shop" value={formatDay(seller.joinedAt)} />
        <InfoRow icon={Store} label="Vendeur depuis" value={formatDay(seller.sellerSince)} />
      </Card>
      <SectionTitle label="Activité commerciale" />
      <Card>
        <StatGrid
          items={[
            { label: "Produits publiés", value: seller.products },
            { label: "Produits en vente", value: seller.activeProducts, tone: "green" },
            { label: "Commandes reçues", value: seller.orders, tone: "orange" },
          ]}
        />
        <InfoRow icon={Tag} label="Dernier produit publié" value={formatAgo(seller.lastProductAt)} />
        <InfoRow icon={Receipt} label="Dernière commande" value={formatAgo(seller.lastOrderAt)} />
      </Card>
      <ActionButton icon={ChartColumn} label="Voir les rapports de vente" href="/shops/reports" />
      <ActionButton icon={Tags} label="Voir les produits" tone="blue" href="/shops/products" />
      <Muted>
        Le propriétaire ne peut pas être retiré de son Business, et son compte Kuetu Shop n’est jamais
        supprimé depuis cette page. Une équipe de vendeurs par Business n’existe pas encore dans
        Kuetu Shop.
      </Muted>
    </>
  );
}
