"use client";

import { useBackNav } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { DateFilter } from "@/components/deliveries/date-filter";
import { DeliveryList, type DeliveryState } from "@/components/deliveries/delivery-list";
import { PhotoRow } from "@/components/photo-input";
import { WorkTabs } from "@/components/deliveries/tabs";
import { ConfirmSheet, CourierForm, type Confirmation } from "@/components/shop-users/forms";
import { CourierBadges, FleetBadges, OrderBadge } from "@/components/shop-users/rows";
import {
  ActionButton,
  Badge,
  Card,
  ContactRows,
  Hero,
  InfoRow,
  Muted,
  RowCard,
  SectionTitle,
  StatGrid,
} from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { ALL_DAYS, type DayFilter } from "@/lib/day-filter";
import { vehicleText } from "@/lib/delivery/vehicle";
import { orderStatusLabel } from "@/lib/order-status-label";
import {
  formatAgo,
  formatDay,
  INCIDENT_LABEL,
  partnersApi,
  type CourierDetail as Detail,
  type CourierInput,
  type DeliveryRow,
} from "@/lib/shop-users-client";
import { useResource } from "@/lib/use-resource";
import {
  Bike,
  Building2,
  Calendar,
  CircleAlert,
  CirclePause,
  CirclePlay,
  CircleUser,
  GitBranch,
  House,
  Map as MapIcon,
  SquarePen,
  TriangleAlert,
  UserMinus,
} from "lucide-react";
import { useState } from "react";

/**
 * Fiche livreur. Sans `partnerId` : vue boutique en lecture seule, courses de
 * la boutique. Avec : toutes ses courses et les actions réservées au
 * partenaire et à l'équipe Kuetu Shop. `fleet` : vue du responsable de la
 * société, limitée à ce qui sert au travail, courses filtrées par date.
 */
export function CourierDetail({
  courier,
  partnerId,
  fleet = false,
  reload,
}: {
  courier: Detail;
  partnerId?: string;
  fleet?: boolean;
  reload: () => void;
}) {
  const { stats } = courier;
  const noIncident = courier.incidents.length === 0;
  return (
    <>
      <Hero
        name={courier.name}
        image={courier.image}
        line={courier.lastSeenAt ? `Vu ${formatAgo(courier.lastSeenAt)}` : "Pas encore connecté"}
        badges={fleet ? <FleetBadges courier={courier} /> : <CourierBadges courier={courier} />}
      />
      {courier.suspended && courier.suspendedReason ? (
        <div>
          <Badge tone="red" icon={CircleAlert} label={`Suspendu : ${courier.suspendedReason}`} />
        </div>
      ) : null}

      <SectionTitle label="Profil" />
      <Card>
        <ContactRows phone={courier.phone} email={courier.email} />
        <InfoRow
          icon={MapIcon}
          label={courier.zones.length > 1 ? "Zones de livraison" : "Zone de livraison"}
          value={courier.zones.map((zone) => zone.commune).join(", ")}
        />
        <InfoRow icon={Bike} label="Moyens de transport" value={vehicleText(courier.vehicleTypes)} />
        {partnerId ? <InfoRow icon={House} label="Adresse" value={courier.address} /> : null}
        {fleet ? null : (
          <>
            <InfoRow
              icon={Building2}
              label="Partenaire"
              value={courier.partner?.name ?? "Aucun (indépendant)"}
            />
            <InfoRow icon={Calendar} label="Inscrit le" value={formatDay(courier.joinedAt)} />
            <InfoRow
              icon={CircleUser}
              label="Compte Kuetu Shop"
              value={courier.hasAccount ? "Relié" : "Pas encore relié"}
            />
          </>
        )}
      </Card>
      {fleet && !courier.hasAccount ? (
        <Muted>
          Pas encore de compte Kuetu Shop relié. Ce livreur doit s’inscrire avec ce numéro.
        </Muted>
      ) : null}

      {fleet ? null : (
        <>
          <SectionTitle label={partnerId ? "Activité" : "Activité pour votre Business"} />
          <Card>
            <StatGrid
              items={[
                { label: "Livraisons au total", value: stats.total },
                { label: "Terminées", value: stats.completed, tone: "green" },
                { label: "En cours", value: stats.ongoing, tone: "orange" },
                { label: "Annulées", value: stats.cancelled },
                { label: "Échouées", value: stats.failed, tone: stats.failed ? "red" : undefined },
                {
                  label: "Incidents",
                  value: stats.incidents,
                  tone: stats.incidents ? "red" : undefined,
                },
                {
                  label: "Taux de réussite",
                  value: stats.successRate === null ? "—" : `${stats.successRate} %`,
                },
                {
                  label: "Durée moyenne",
                  value: stats.avgDeliveryMin === null ? "—" : `${stats.avgDeliveryMin} min`,
                },
              ]}
            />
          </Card>
        </>
      )}

      {partnerId ? <ManageCourier courier={courier} partnerId={partnerId} reload={reload} /> : null}

      {fleet && partnerId ? (
        <FleetDeliveries partnerId={partnerId} courierId={courier.id} />
      ) : (
        <>
          <Deliveries
            title="Livraisons en cours"
            rows={courier.ongoing}
            empty="Aucune course en cours."
          />
          <Deliveries
            title="Historique des livraisons"
            rows={courier.history}
            empty="Pas encore de course terminée."
          />
        </>
      )}

      {noIncident && fleet ? null : <SectionTitle label="Incidents" />}
      {noIncident ? fleet ? null : (
        <Card>
          <Muted>Aucun incident signalé.</Muted>
        </Card>
      ) : (
        courier.incidents.map((incident) => (
          <Card key={incident.id} className="flex-row">
            <TriangleAlert aria-hidden className="size-[18px] shrink-0 text-primary" />
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <p className="text-sm leading-[19px] font-extrabold">
                {INCIDENT_LABEL[incident.type] ?? incident.type}
              </p>
              <Muted>
                {incident.note ? `${incident.note} · ` : ""}
                {formatAgo(incident.createdAt)}
              </Muted>
              <PhotoRow photos={incident.photoUrl ? [incident.photoUrl] : []} />
              {incident.status === "RESOLVED" ? (
                <Badge tone="green" label="Résolu" />
              ) : (
                <Badge tone="orange" label="Ouvert" />
              )}
            </div>
          </Card>
        ))
      )}
    </>
  );
}

function ManageCourier({
  courier,
  partnerId,
  reload,
}: {
  courier: Detail;
  partnerId: string;
  reload: () => void;
}) {
  const backNav = useBackNav();
  const { busy, act } = usePeopleAction();
  const [pending, setPending] = useState<Confirmation | null>(null);
  const [editing, setEditing] = useState(false);
  const zones = useResource(editing ? `zones:${partnerId}` : null, async () =>
    (await partnersApi.detail(partnerId)).zones,
  );
  const { id, available } = courier;

  function askAvailability() {
    const next = !available;
    setPending({
      title: next ? "Remettre ce livreur disponible ?" : "Mettre ce livreur en pause ?",
      message: next
        ? "Il pourra de nouveau recevoir des courses."
        : "Il ne recevra plus de nouvelles courses. Ses courses en cours continuent.",
      label: next ? "Rendre disponible" : "Mettre en pause",
      destructive: !next,
      run: async () => {
        await partnersApi.updateCourier(partnerId, id, { isAvailable: next });
        reload();
        return next ? "Livreur disponible" : "Livreur en pause";
      },
    });
  }

  function askRelease() {
    setPending({
      title: "Rendre ce livreur à la plateforme ?",
      message:
        "Il ne sera plus réservé à son Business et pourra recevoir les courses de toute la plateforme. Son historique reste intact.",
      label: "Rendre à la plateforme",
      run: async () => {
        await partnersApi.courierAction(partnerId, id, "release_shop");
        reload();
        return "Livreur rendu à la plateforme";
      },
    });
  }

  function askRemove() {
    setPending({
      title: "Voulez-vous vraiment retirer ce livreur de ce partenaire ?",
      message:
        "Il redevient livreur indépendant. Son compte Kuetu Shop, ses courses en cours et son historique sont conservés.",
      label: "Retirer",
      destructive: true,
      run: async () => {
        const { ongoing } = await partnersApi.courierAction(partnerId, id, "remove_from_partner");
        // Cette fiche n'est plus accessible au partenaire.
        backNav?.leave(`/partner/${partnerId}`);
        return ongoing > 0
          ? `Livreur retiré · ${ongoing} course(s) en cours conservée(s)`
          : "Livreur retiré du partenaire";
      },
    });
  }

  function save(input: CourierInput) {
    void act(async () => {
      await partnersApi.updateCourier(partnerId, id, input);
      reload();
      return "Informations enregistrées";
    }).then((ok) => ok && setEditing(false));
  }

  const [first = "", ...rest] = courier.name.split(" ");
  return (
    <>
      <SectionTitle label="Actions" />
      <ActionButton
        icon={available ? CirclePause : CirclePlay}
        label={available ? "Mettre en pause (indisponible)" : "Rendre disponible"}
        tone={available ? "orange" : "green"}
        disabled={courier.suspended}
        onClick={askAvailability}
      />
      <ActionButton
        icon={SquarePen}
        label="Modifier les informations"
        tone="blue"
        onClick={() => setEditing(true)}
      />
      {courier.kind === "shop" ? (
        <ActionButton
          icon={GitBranch}
          label="Rendre à la plateforme"
          tone="violet"
          onClick={askRelease}
        />
      ) : null}
      <ActionButton icon={UserMinus} label="Retirer du partenaire" tone="red" onClick={askRemove} />

      {editing ? (
        <CourierForm
          title="Modifier le livreur"
          submitLabel="Enregistrer"
          busy={busy}
          zones={zones.data ?? []}
          initial={{
            ...courier,
            firstName: courier.firstName ?? first,
            lastName: courier.lastName ?? rest.join(" "),
          }}
          onClose={() => setEditing(false)}
          onSubmit={save}
        />
      ) : null}
      {pending ? (
        <ConfirmSheet
          action={pending}
          busy={busy}
          onClose={() => setPending(null)}
          onConfirm={(reason) =>
            void act(() => pending.run(reason)).then((ok) => ok && setPending(null))
          }
        />
      ) : null}
    </>
  );
}

/** Courses de ce livreur vues par sa société (pas de lien vers la commande). */
function FleetDeliveries({ partnerId, courierId }: { partnerId: string; courierId: string }) {
  const [tab, setTab] = useState<DeliveryState>("ongoing");
  const [day, setDay] = useState<DayFilter>(ALL_DAYS);
  return (
    <>
      <SectionTitle label="Ses courses" />
      <WorkTabs
        label="Courses du livreur"
        options={[
          { key: "ongoing", label: "En cours" },
          { key: "delivered", label: "Livrées" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <DateFilter value={day} onChange={setDay} />
      <DeliveryList scope={{ partnerId, courierId }} state={tab} filter={day} />
    </>
  );
}

function Deliveries({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: DeliveryRow[];
  empty: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <SectionTitle label={title} />
      {rows.length === 0 ? (
        <Card>
          <Muted>{empty}</Muted>
        </Card>
      ) : (
        rows.map((row) => (
          <RowCard key={row.id} href={`/orders/${row.id}`}>
            <p className="text-sm leading-[19px] font-extrabold break-words">{row.product.title}</p>
            <Muted>
              {[row.shop.name, row.commune, formatDay(row.deliveredAt ?? row.createdAt)]
                .filter(Boolean)
                .join(" · ")}
            </Muted>
            <OrderBadge status={row.status} label={orderStatusLabel(t, row.status)} />
          </RowCard>
        ))
      )}
    </>
  );
}
