"use client";

import {
  ConfirmSheet,
  CourierForm,
  ManagerForm,
  PartnerForm,
  type Confirmation,
} from "@/components/shop-users/forms";
import { CredentialsDialog, type ShownCredentials } from "@/components/shop-users/credentials-dialog";
import { PartnerRates } from "@/components/shop-users/partner-rates";
import { CourierRow, PartnerBadge } from "@/components/shop-users/rows";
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
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { vehicleText } from "@/lib/delivery/vehicle";
import {
  formatDay,
  PARTNER_STATUS_LABEL,
  partnersApi,
  PeopleError,
  plural,
  type CourierInput,
  type Zone,
  type PartnerAction,
  type PartnerDetail as Detail,
} from "@/lib/shop-users-client";
import {
  Calendar,
  CirclePause,
  CirclePlay,
  CircleX,
  FileText,
  Flag,
  Map as MapIcon,
  MapPin,
  Search,
  SquarePen,
  Truck,
  User,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useState } from "react";

const STATUS_COPY: Record<PartnerAction, Omit<Confirmation, "run"> & { done: string }> = {
  suspend: {
    title: "Voulez-vous suspendre ce partenariat ?",
    message:
      "Ses livreurs ne recevront plus de nouvelles courses. Les courses en cours continuent normalement.",
    label: "Suspendre",
    destructive: true,
    askReason: true,
    done: "Partenariat suspendu",
  },
  reactivate: {
    title: "Voulez-vous réactiver ce partenaire ?",
    message: "Ses livreurs disponibles pourront de nouveau recevoir des courses.",
    label: "Réactiver",
    done: "Partenaire réactivé",
  },
  end: {
    title: "Mettre fin à ce partenariat ?",
    message:
      "Le partenariat sera terminé. Les comptes des livreurs et tout leur historique de livraison sont conservés.",
    label: "Mettre fin",
    destructive: true,
    askReason: true,
    done: "Partenariat terminé",
  },
};

/** Ce que la page « gestion » ajoute à la fiche en lecture seule. */
export type PartnerManagement = {
  platform: boolean;
  zones: Zone[];
  reload: () => void;
};

function statusLine(partner: Detail) {
  const label = PARTNER_STATUS_LABEL[partner.status];
  if (partner.status === "suspended" && partner.suspendedAt) {
    return `${label} depuis le ${formatDay(partner.suspendedAt)}`;
  }
  if (partner.status === "ended" && partner.endedAt) {
    return `${label} le ${formatDay(partner.endedAt)}`;
  }
  return label;
}

/**
 * Fiche partenaire : A. informations, B. livreurs, C. activité, D. gestion.
 * Vue boutique (`shopId`) en lecture seule ; vue gestion pour l'équipe
 * Kuetu Shop et les responsables du partenaire.
 */
export function PartnerDetail({
  partner,
  shopId,
  manage,
}: {
  partner: Detail;
  shopId?: string;
  manage?: PartnerManagement;
}) {
  const { activity } = partner;
  return (
    <>
      <Hero
        square
        name={partner.name}
        image={partner.logoUrl}
        line={`Partenaire depuis le ${formatDay(partner.joinedAt)}`}
        badges={<PartnerBadge status={partner.status} />}
      />
      {partner.status !== "active" && partner.statusReason ? (
        <p className="text-[13px] leading-[18px] font-semibold break-words text-muted-foreground">
          Motif : {partner.statusReason}
        </p>
      ) : null}

      <SectionTitle label="A · Informations générales" />
      <Card>
        <InfoRow icon={User} label="Responsable" value={partner.contactName} />
        <ContactRows phone={partner.phone} email={partner.email} />
        <InfoRow icon={MapPin} label="Adresse" value={partner.address} />
        <InfoRow icon={Truck} label="Moyens de transport" value={vehicleText(partner.vehicleTypes)} />
        <InfoRow icon={MapIcon} label="Zone de couverture" value={partner.coverage} />
        <InfoRow icon={Calendar} label="Date de partenariat" value={formatDay(partner.joinedAt)} />
        <InfoRow icon={Flag} label="Statut" value={statusLine(partner)} />
        {manage ? (
          <>
            <InfoRow icon={FileText} label="RCCM" value={partner.rccm} />
            <InfoRow icon={FileText} label="ID national" value={partner.idnat} />
          </>
        ) : null}
      </Card>

      <SectionTitle
        label={`B · ${manage ? "Ses livreurs" : "Ses livreurs pour votre Business"} (${
          partner.couriers.length < 50 ? partner.couriers.length : "50+"
        })`}
      />
      <Muted>{plural(partner.availableCouriers, "disponible", "disponibles")} maintenant</Muted>
      {manage ? <AddCourier partner={partner} manage={manage} /> : null}
      {partner.couriers.length === 0 ? (
        <Card>
          <Muted>Aucun livreur pour l’instant.</Muted>
        </Card>
      ) : (
        partner.couriers.map((courier) => (
          <CourierRow
            key={courier.id}
            courier={courier}
            href={
              shopId
                ? `/shops/users/${shopId}/couriers/${courier.id}`
                : `/partner/${partner.id}/couriers/${courier.id}`
            }
          />
        ))
      )}
      {manage ? (
        <ActionButton
          icon={Search}
          label="Rechercher dans tous ses livreurs"
          href={`/partner/${partner.id}/couriers`}
        />
      ) : null}

      <SectionTitle label={`C · Activité${manage ? "" : " pour votre Business"}`} />
      <Card>
        <StatGrid
          items={[
            { label: "Livraisons au total", value: activity.total },
            { label: "Terminées", value: activity.completed, tone: "green" },
            { label: "En cours", value: activity.ongoing, tone: "orange" },
            { label: "Annulées", value: activity.cancelled },
            {
              label: "Incidents",
              value: activity.incidents,
              tone: activity.incidents ? "red" : undefined,
            },
            { label: "Échouées", value: activity.failed, tone: activity.failed ? "red" : undefined },
            {
              label: "Performance (réussite)",
              value: activity.successRate === null ? "—" : `${activity.successRate} %`,
              tone: "green",
            },
            {
              label: "Durée moyenne d’une course",
              value: activity.avgDeliveryMin === null ? "—" : `${activity.avgDeliveryMin} min`,
            },
          ]}
        />
      </Card>

      {manage ? (
        <>
          <SectionTitle label="Tarifs de livraison" />
          <PartnerRates partnerId={partner.id} homeCityId={partner.place?.city?.id} />
        </>
      ) : null}

      {manage ? (
        <ManagePartner partner={partner} manage={manage} />
      ) : (
        <Muted>
          Ce partenaire et ses livreurs sont gérés par l’équipe Kuetu Shop et le partenaire lui-même.
        </Muted>
      )}
    </>
  );
}

/** Bouton et formulaires d'ajout d'un livreur à la société. */
export function AddCourier({
  partner,
  manage,
  label = "Ajouter un livreur au partenaire",
}: {
  partner: Detail;
  manage: PartnerManagement;
  label?: string;
}) {
  const { busy, act } = usePeopleAction();
  const [adding, setAdding] = useState(false);
  const [attach, setAttach] = useState<Confirmation | null>(null);
  const [credentials, setCredentials] = useState<ShownCredentials | null>(null);

  async function send(input: CourierInput, attachExisting: boolean) {
    const result = await partnersApi.addCourier(partner.id, { ...input, attachExisting });
    if (result.credentials) {
      setCredentials({ ...result.credentials, name: `${input.firstName} ${input.lastName}` });
    }
    manage.reload();
    return result.attached ? "Livreur rattaché à votre flotte" : "Livreur ajouté";
  }

  function add(input: CourierInput) {
    void act(
      () => send(input, false),
      (error) => {
        // Un livreur indépendant a déjà ce numéro : proposer de le rattacher.
        if (!(error instanceof PeopleError) || error.code !== "COURIER_EXISTS") return false;
        const { name } = (error.body.courier ?? {}) as { name?: string };
        setAdding(false);
        setAttach({
          title: "Rattacher ce livreur ?",
          message: `Un livreur indépendant${name ? `, ${name},` : ""} utilise déjà ce numéro. Voulez-vous le rattacher à votre flotte ? Son compte et son historique restent les siens.`,
          label: "Rattacher",
          run: () => send(input, true),
        });
        return true;
      },
    ).then((ok) => ok && setAdding(false));
  }

  const closed = partner.status !== "active";
  return (
    <>
      <ActionButton
        icon={UserPlus}
        label={label}
        disabled={closed}
        onClick={() => setAdding(true)}
      />
      {closed ? (
        <Muted>L’ajout de livreurs est fermé tant que le partenariat n’est pas actif.</Muted>
      ) : null}
      {adding ? (
        <CourierForm
          title="Ajouter un livreur"
          submitLabel="Ajouter"
          zones={manage.zones}
          city={partner.place?.city}
          busy={busy}
          onClose={() => setAdding(false)}
          onSubmit={add}
        />
      ) : null}
      {credentials ? <CredentialsDialog shown={credentials} onClose={() => setCredentials(null)} /> : null}
      {attach ? (
        <ConfirmSheet
          action={attach}
          busy={busy}
          onClose={() => setAttach(null)}
          onConfirm={(reason) =>
            void act(() => attach.run(reason)).then((ok) => ok && setAttach(null))
          }
        />
      ) : null}
    </>
  );
}

function ManagePartner({ partner, manage }: { partner: Detail; manage: PartnerManagement }) {
  const { platform, reload } = manage;
  const { busy, act } = usePeopleAction();
  const [form, setForm] = useState<"info" | "manager" | null>(null);
  const [pending, setPending] = useState<Confirmation | null>(null);

  function askStatus(action: PartnerAction) {
    const { done, ...copy } = STATUS_COPY[action];
    setPending({
      ...copy,
      run: async (reason) => {
        await partnersApi.setStatus(partner.id, action, reason);
        reload();
        return done;
      },
    });
  }

  function askRemove(memberId: string, name: string) {
    setPending({
      title: "Retirer ce responsable ?",
      message: `${name} n’aura plus accès à l’espace partenaire. Son compte Kuetu Shop n’est pas supprimé.`,
      label: "Retirer",
      destructive: true,
      run: async () => {
        await partnersApi.removeMember(partner.id, memberId);
        reload();
        return "Responsable retiré";
      },
    });
  }

  function save(action: () => Promise<unknown>, done: string) {
    void act(async () => {
      await action();
      reload();
      return done;
    }).then((ok) => ok && setForm(null));
  }

  return (
    <>
      <SectionTitle label="D · Gestion du partenariat" />
      <ActionButton
        icon={SquarePen}
        label="Modifier les informations"
        tone="blue"
        onClick={() => setForm("info")}
      />
      {platform ? (
        <>
          {partner.status === "active" ? (
            <ActionButton
              icon={CirclePause}
              label="Suspendre temporairement le partenariat"
              onClick={() => askStatus("suspend")}
            />
          ) : (
            <ActionButton
              icon={CirclePlay}
              label="Réactiver le partenariat"
              tone="green"
              onClick={() => askStatus("reactivate")}
            />
          )}
          {partner.status !== "ended" ? (
            <ActionButton
              icon={CircleX}
              label="Mettre fin au partenariat"
              tone="red"
              onClick={() => askStatus("end")}
            />
          ) : null}
        </>
      ) : (
        <Muted>
          La suspension, la réactivation et la fin du partenariat se décident avec l’équipe Kuetu Shop.
        </Muted>
      )}

      <SectionTitle label="Responsables du partenaire" />
      <Card>
        {partner.members.length === 0 ? (
          <Muted>Aucun responsable : l’équipe Kuetu Shop gère seule.</Muted>
        ) : (
          partner.members.map((member) => (
            <div key={member.id} className="flex items-center gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold break-words">{member.user.name}</p>
                <Muted>
                  {[
                    member.role === "owner" ? "Responsable principal" : "Gestionnaire",
                    member.user.phone,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
              </div>
              {platform ? (
                <button
                  type="button"
                  aria-label={`Retirer ${member.user.name}`}
                  onClick={() => askRemove(member.id, member.user.name)}
                  className="-mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:text-destructive focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <UserMinus aria-hidden className="size-[18px]" />
                </button>
              ) : null}
            </div>
          ))
        )}
        {platform ? (
          <ActionButton
            icon={UserPlus}
            label="Ajouter un responsable"
            tone="violet"
            onClick={() => setForm("manager")}
          />
        ) : null}
      </Card>

      {form === "info" ? (
        <PartnerForm
          partner={partner}
          legal={platform}
          busy={busy}
          onClose={() => setForm(null)}
          onSubmit={(input) =>
            save(() => partnersApi.update(partner.id, input), "Informations enregistrées")
          }
        />
      ) : null}
      {form === "manager" ? (
        <ManagerForm
          busy={busy}
          onClose={() => setForm(null)}
          onSubmit={(phone) =>
            save(() => partnersApi.addMember(partner.id, phone), "Responsable ajouté")
          }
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
