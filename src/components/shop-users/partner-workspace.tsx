"use client";

import { DateFilter } from "@/components/deliveries/date-filter";
import { DeliveryList } from "@/components/deliveries/delivery-list";
import { LossPanel } from "@/components/delivery/loss-panel";
import { MissionsPanel } from "@/components/delivery/missions-panel";
import { WorkTabs } from "@/components/deliveries/tabs";
import { PartnerForm } from "@/components/shop-users/forms";
import { PartnerRates } from "@/components/shop-users/partner-rates";
import { AddCourier, type PartnerManagement } from "@/components/shop-users/partner-detail";
import { FleetRow, PartnerBadge } from "@/components/shop-users/rows";
import {
  ActionButton,
  Card,
  ContactRows,
  EmptyState,
  Hero,
  InfoRow,
  Muted,
  SectionTitle,
} from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { PartnerSupervision } from "@/components/supervision/partner-panel";
import { PartnerParcels } from "@/components/shipments/partner-parcels";
import { ALL_DAYS, type DayFilter } from "@/lib/day-filter";
import { vehicleText } from "@/lib/delivery/vehicle";
import { partnersApi, plural, type PartnerDetail } from "@/lib/shop-users-client";
import { Map as MapIcon, MapPin, Search, SquarePen, TriangleAlert, Truck, User, Users } from "lucide-react";
import { useState } from "react";

const TABS = [
  { key: "ongoing", label: "En cours" },
  { key: "delivered", label: "Livrées" },
  { key: "parcels", label: "Colis" },
  { key: "missions", label: "Missions" },
  { key: "couriers", label: "Livreurs" },
  { key: "rates", label: "Tarifs" },
  { key: "supervision", label: "Suivi" },
  { key: "company", label: "Société" },
] as const;

/** La recherche dans toute la flotte n'est utile qu'au-delà de quelques livreurs. */
const SEARCH_FROM = 8;

/**
 * Espace d'un responsable de société de livraison : les courses de ses
 * livreurs (en cours, livrées, par date), ses livreurs et les coordonnées de
 * la société. Le reste (statut, pièces légales) est géré par Kwetu Shop.
 */
export function PartnerWorkspace({
  partner,
  manage,
}: {
  partner: PartnerDetail;
  manage: PartnerManagement;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("ongoing");
  const [day, setDay] = useState<DayFilter>(ALL_DAYS);
  const [losses, setLosses] = useState(false);
  const active = partner.status === "active";
  return (
    <>
      <Hero
        square
        name={partner.name}
        image={partner.logoUrl}
        line={`${plural(partner.availableCouriers, "livreur disponible", "livreurs disponibles")} maintenant`}
        badges={active ? undefined : <PartnerBadge status={partner.status} />}
      />
      {active ? null : (
        <Muted>
          Vos livreurs ne reçoivent pas de nouvelles courses.
          {partner.statusReason ? ` Motif : ${partner.statusReason}.` : ""}
        </Muted>
      )}

      <WorkTabs label="Espace partenaire" options={TABS} value={tab} onChange={setTab} />

      {tab === "ongoing" ? (
        <>
          <ActionButton
            icon={TriangleAlert}
            label={losses ? "Fermer les colis perdus" : "Colis perdus ou abîmés"}
            onClick={() => setLosses((on) => !on)}
          />
          {losses ? <LossPanel companyId={partner.id} /> : null}
        </>
      ) : null}

      {tab === "ongoing" || tab === "delivered" ? (
        <>
          <DateFilter value={day} onChange={setDay} />
          <DeliveryList scope={{ partnerId: partner.id }} state={tab} filter={day} />
        </>
      ) : null}

      {tab === "parcels" ? <PartnerParcels companyId={partner.id} /> : null}

      {tab === "missions" ? <MissionsPanel companyId={partner.id} /> : null}

      {tab === "supervision" ? <PartnerSupervision companyId={partner.id} /> : null}

      {tab === "couriers" ? (
        <>
          <AddCourier partner={partner} manage={manage} label="Ajouter un livreur" />
          {partner.couriers.length === 0 ? (
            <EmptyState icon={Users} title="Aucun livreur pour l’instant" />
          ) : (
            partner.couriers.map((courier) => (
              <FleetRow
                key={courier.id}
                courier={courier}
                href={`/partner/${partner.id}/couriers/${courier.id}`}
              />
            ))
          )}
          {partner.couriers.length > SEARCH_FROM ? (
            <ActionButton
              icon={Search}
              label="Rechercher dans tous vos livreurs"
              href={`/partner/${partner.id}/couriers`}
            />
          ) : null}
        </>
      ) : null}

      {tab === "rates" ? <PartnerRates partnerId={partner.id} homeCityId={partner.place?.city?.id} /> : null}

      {tab === "company" ? <Company partner={partner} reload={manage.reload} /> : null}
    </>
  );
}

function Company({ partner, reload }: { partner: PartnerDetail; reload: () => void }) {
  const { busy, act } = usePeopleAction();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Card>
        <InfoRow icon={User} label="Responsable" value={partner.contactName} />
        <ContactRows phone={partner.phone} email={partner.email} />
        <InfoRow icon={MapPin} label="Adresse" value={partner.address} />
        <InfoRow icon={Truck} label="Moyens de transport" value={vehicleText(partner.vehicleTypes)} />
        <InfoRow icon={MapIcon} label="Zone de couverture" value={partner.coverage} />
      </Card>
      <ActionButton
        icon={SquarePen}
        label="Modifier les informations"
        tone="blue"
        onClick={() => setEditing(true)}
      />
      <SectionTitle label="Qui gère cet espace" />
      <Card>
        {partner.members.map((member) => (
          <div key={member.id}>
            <p className="text-[15px] leading-5 font-extrabold break-words">{member.user.name}</p>
            <Muted>{member.role === "owner" ? "Responsable principal" : "Gestionnaire"}</Muted>
          </div>
        ))}
      </Card>
      <Muted>
        Pour ajouter un responsable ou arrêter le partenariat, contactez l’équipe Kwetu Shop.
      </Muted>
      {editing ? (
        <PartnerForm
          partner={partner}
          legal={false}
          busy={busy}
          onClose={() => setEditing(false)}
          onSubmit={(input) =>
            void act(async () => {
              await partnersApi.update(partner.id, input);
              reload();
              return "Informations enregistrées";
            }).then((ok) => ok && setEditing(false))
          }
        />
      ) : null}
    </>
  );
}
