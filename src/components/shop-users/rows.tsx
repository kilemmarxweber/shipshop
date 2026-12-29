/** Lignes de liste par catégorie (boutique et espace partenaire). */
import { Badge, PersonRow } from "@/components/shop-users/ui";
import {
  formatAgo,
  formatDay,
  KIND_LABEL,
  PARTNER_STATUS_LABEL,
  plural,
  type Courier,
  type Customer,
  type Partner,
  type PartnerStatus,
  type Seller,
} from "@/lib/shop-users-client";
import { Building2, Store, User } from "lucide-react";

export function AccountBadge({ suspended }: { suspended: boolean }) {
  return suspended ? <Badge tone="red" label="Compte suspendu" /> : <Badge tone="green" label="Actif" />;
}

export function PartnerBadge({ status }: { status: PartnerStatus }) {
  const tone = status === "active" ? "green" : status === "suspended" ? "orange" : "grey";
  return <Badge tone={tone} label={PARTNER_STATUS_LABEL[status]} />;
}

/** Statut d'une commande ou d'une course : vert abouti, rouge échoué. */
export function OrderBadge({ status, label }: { status: string; label: string }) {
  const tone = ["DELIVERED", "PICKED_UP"].includes(status)
    ? "green"
    : ["CANCELLED", "REFUNDED", "FAILED"].includes(status)
      ? "red"
      : "orange";
  return <Badge tone={tone} label={label} />;
}

const KIND = {
  partner: { tone: "violet", icon: Building2 },
  shop: { tone: "blue", icon: Store },
  independent: { tone: "grey", icon: User },
} as const;

export function CourierBadges({ courier }: { courier: Courier }) {
  return (
    <>
      <Badge
        {...KIND[courier.kind]}
        label={
          courier.kind === "shop" && courier.assignedHere
            ? "Affecté à votre boutique"
            : KIND_LABEL[courier.kind]
        }
      />
      {courier.suspended ? (
        <Badge tone="red" label="Compte suspendu" />
      ) : courier.available ? (
        <Badge tone="green" label="Disponible" />
      ) : (
        <Badge tone="orange" label="Indisponible" />
      )}
    </>
  );
}

export function SellerRow({ seller, href }: { seller: Seller; href: string }) {
  return (
    <PersonRow
      href={href}
      name={seller.name}
      image={seller.image}
      subtitle={`Propriétaire · ${plural(seller.products, "produit", "produits")} · ${plural(seller.orders, "commande", "commandes")}`}
      meta={`Vendeur depuis le ${formatDay(seller.sellerSince)}`}
      badges={<AccountBadge suspended={seller.suspended} />}
    />
  );
}

export function CustomerRow({ customer, href }: { customer: Customer; href: string }) {
  return (
    <PersonRow
      href={href}
      name={customer.name}
      image={customer.image}
      subtitle={`${plural(customer.orders, "commande", "commandes")} · dernière activité ${formatAgo(customer.lastActivityAt)}`}
      meta={`Client depuis le ${formatDay(customer.firstInteractionAt)}`}
      badges={customer.suspended ? <AccountBadge suspended /> : undefined}
    />
  );
}

export function CourierRow({ courier, href }: { courier: Courier; href: string }) {
  const where = [courier.zone, courier.partner?.name].filter(Boolean).join(" · ");
  return (
    <PersonRow
      href={href}
      name={courier.name}
      image={courier.image}
      subtitle={where || courier.phone}
      meta={`${plural(courier.stats.completed, "livraison", "livraisons")} · vu ${formatAgo(courier.lastSeenAt)}`}
      badges={<CourierBadges courier={courier} />}
    />
  );
}

/** Livreur vu par sa société : où le joindre, s'il est libre, ses courses. */
export function FleetRow({ courier, href }: { courier: Courier; href: string }) {
  return (
    <PersonRow
      href={href}
      name={courier.name}
      image={courier.image}
      subtitle={[courier.zone, courier.phone].filter(Boolean).join(" · ")}
      meta={`${courier.stats.ongoing} en cours · ${plural(courier.stats.completed, "livrée", "livrées")}`}
      badges={<FleetBadges courier={courier} />}
    />
  );
}

export function FleetBadges({ courier }: { courier: Courier }) {
  return (
    <>
      {courier.suspended ? (
        <Badge tone="red" label="Suspendu par Kwetu Shop" />
      ) : courier.available ? (
        <Badge tone="green" label="Disponible" />
      ) : (
        <Badge tone="orange" label="En pause" />
      )}
      {courier.kind === "shop" ? <Badge tone="blue" icon={Store} label="Affecté à une boutique" /> : null}
      {courier.hasAccount ? null : <Badge tone="grey" label="Pas encore inscrit" />}
    </>
  );
}

export function PartnerRow({ partner, href }: { partner: Partner; href: string }) {
  const sub = [partner.contactName, partner.coverage].filter(Boolean).join(" · ");
  return (
    <PersonRow
      square
      href={href}
      name={partner.name}
      image={partner.logoUrl}
      subtitle={sub || partner.phone}
      meta={`${plural(partner.couriers, "livreur", "livreurs")} · partenaire depuis le ${formatDay(partner.joinedAt)}`}
      badges={<PartnerBadge status={partner.status} />}
    />
  );
}
