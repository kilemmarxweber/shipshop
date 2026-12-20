"use client";

import { PageLoader } from "@/components/page-loader";
import { PartnerForm } from "@/components/shop-users/forms";
import { ManagedPartner } from "@/components/shop-users/managed-partner";
import { PeopleList } from "@/components/shop-users/people-list";
import { PartnerRow } from "@/components/shop-users/rows";
import { ActionButton, ErrorState, PeoplePage } from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { NO_FILTERS, partnersApi, type Partner } from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { useResource } from "@/lib/use-resource";
import { CirclePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Espace partenaire : les responsables d'une société de livraison suivent
 * leurs livreurs ; l'équipe ShipShop crée et gère tous les partenaires. C'est
 * aussi le profil d'un compte partenaire.
 */
export function PartnerSpace() {
  const router = useRouter();
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const { busy, act } = usePeopleAction();
  const [creating, setCreating] = useState(false);
  const mine = useResource(userId ? `partners:${userId}` : null, () =>
    partnersApi.list(NO_FILTERS, 1),
  );
  if (!userId || mine.loading) return <PageLoader />;
  if (!mine.data) {
    return (
      <PeoplePage>
        <ErrorState message={mine.error ?? "Chargement impossible"} onRetry={mine.retry} />
      </PeoplePage>
    );
  }
  const { role, total, items } = mine.data;
  // Un responsable d'un seul partenaire arrive directement sur sa fiche.
  if (role === "partner" && total === 1 && items[0]) return <ManagedPartner id={items[0].id} />;

  const platform = role === "platform";
  return (
    <>
      <PeopleList<Partner>
        listKey={`${userId}:partners`}
        title={platform ? "Partenaires de livraison" : "Mon espace partenaire"}
        subtitle={
          platform
            ? "Créez les partenaires, suivez leurs livreurs et gérez les partenariats."
            : "Les sociétés de livraison que vous gérez."
        }
        fetchPage={(filters, page) => partnersApi.list(filters, page)}
        searchPlaceholder="Nom, responsable ou zone"
        filterable={role !== "none"}
        emptyTitle={role === "none" ? "Aucun partenaire" : "Aucun partenaire pour l’instant"}
        emptyBody={
          role === "none"
            ? "Votre compte ne gère aucune société de livraison. L’équipe ShipShop ouvre l’accès aux partenaires."
            : undefined
        }
        headerExtra={
          platform ? (
            <ActionButton
              icon={CirclePlus}
              label="Créer un partenaire"
              onClick={() => setCreating(true)}
            />
          ) : undefined
        }
        renderItem={(partner) => <PartnerRow partner={partner} href={`/partner/${partner.id}`} />}
      />
      {creating ? (
        <PartnerForm
          legal
          busy={busy}
          onClose={() => setCreating(false)}
          onSubmit={(input) =>
            void act(async () => {
              const { partner } = await partnersApi.create(input);
              setCreating(false);
              router.push(`/partner/${partner.id}`);
              return "Partenaire créé";
            })
          }
        />
      ) : null}
    </>
  );
}
