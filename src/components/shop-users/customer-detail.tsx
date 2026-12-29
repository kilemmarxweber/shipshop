"use client";

import { useI18n } from "@/components/i18n-provider";
import { ConfirmSheet, type Confirmation } from "@/components/shop-users/forms";
import { AccountBadge, OrderBadge } from "@/components/shop-users/rows";
import {
  ActionButton,
  Card,
  ContactRows,
  EmptyState,
  Hero,
  InfoRow,
  Muted,
  RowCard,
  SectionTitle,
  StatGrid,
} from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { Textarea } from "@/components/ui/textarea";
import { orderStatusLabel } from "@/lib/order-status-label";
import { formatAgo, formatDay, shopUsersApi, type CustomerDetail as Detail } from "@/lib/shop-users-client";
import { formatMoney } from "@/lib/utils";
import { Calendar, CirclePlus, Clock, Receipt, Trash2 } from "lucide-react";
import { useState } from "react";

export function CustomerDetail({
  shopId,
  customer,
  reload,
}: {
  shopId: string;
  customer: Detail;
  reload: () => void;
}) {
  const { t } = useI18n();
  const { busy, act } = usePeopleAction();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Confirmation | null>(null);

  function addNote() {
    const body = draft.trim();
    if (!body) return;
    void act(async () => {
      await shopUsersApi.addNote(shopId, customer.id, body);
      setDraft("");
      reload();
      return "Note ajoutée";
    });
  }

  function askDelete(noteId: string) {
    setPending({
      title: "Retirer cette note ?",
      message: "Elle ne sera plus affichée. Le client n’en est pas informé.",
      label: "Retirer",
      destructive: true,
      run: async () => {
        await shopUsersApi.deleteNote(shopId, customer.id, noteId);
        reload();
        return "Note retirée";
      },
    });
  }

  return (
    <>
      <Hero
        name={customer.name}
        image={customer.image}
        line={`Client depuis le ${formatDay(customer.firstInteractionAt)}`}
        badges={customer.suspended ? <AccountBadge suspended /> : undefined}
      />

      <SectionTitle label="Contact" />
      <Card>
        <ContactRows phone={customer.phone} email={customer.email} />
        <InfoRow icon={Calendar} label="Inscrit sur Kwetu Shop" value={formatDay(customer.joinedAt)} />
        <InfoRow icon={Clock} label="Dernière activité" value={formatAgo(customer.lastActivityAt)} />
      </Card>

      <SectionTitle label="Achats dans votre boutique" />
      <Card>
        <StatGrid
          items={[
            { label: "Commandes", value: customer.orderCount, tone: "orange" },
            { label: "Précommandes ShipDeal", value: customer.preorders },
            ...customer.spent.map((row) => ({
              label: `Total des achats (${row.currency})`,
              value: formatMoney(row.cents, row.currency),
              tone: "green" as const,
            })),
          ]}
        />
        {customer.spent.length === 0 ? (
          <Muted>
            Aucun achat abouti pour l’instant (les commandes annulées ne comptent pas).
          </Muted>
        ) : null}
      </Card>

      <SectionTitle label="Historique des commandes" />
      {customer.orders.length === 0 ? (
        <EmptyState icon={Receipt} title="Aucune commande" />
      ) : (
        customer.orders.map((order) => (
          <RowCard key={order.id} href={`/orders/${order.id}`}>
            <p className="text-sm leading-[19px] font-extrabold break-words">
              {order.quantity > 1 ? `${order.quantity} × ` : ""}
              {order.product.title}
            </p>
            <Muted>
              {formatDay(order.createdAt)} · {formatMoney(order.totalCents, order.currency)}
            </Muted>
            <OrderBadge status={order.status} label={orderStatusLabel(t, order.status)} />
          </RowCard>
        ))
      )}

      <SectionTitle label="Notes internes" />
      <Card>
        <Muted>Visibles par vous et l’équipe Kwetu Shop uniquement, jamais par le client.</Muted>
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Ex. préfère être livré le soir"
          aria-label="Nouvelle note interne"
          rows={3}
          maxLength={1000}
          className="rounded-xl text-base"
        />
        <ActionButton
          icon={CirclePlus}
          label={busy && !pending ? "Enregistrement…" : "Ajouter la note"}
          onClick={addNote}
          disabled={busy || !draft.trim()}
        />
        {customer.notes.map((note) => (
          <div
            key={note.id}
            className="flex items-start gap-2 border-t border-[rgba(127,127,140,0.22)] pt-2.5"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="text-sm leading-[19px] font-semibold break-words whitespace-pre-wrap">
                {note.body}
              </p>
              <Muted>
                {note.author?.name ?? "Compte supprimé"} · {formatAgo(note.createdAt)}
              </Muted>
            </div>
            <button
              type="button"
              aria-label="Retirer la note"
              onClick={() => askDelete(note.id)}
              className="-my-1.5 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:text-destructive focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Trash2 aria-hidden className="size-[18px]" />
            </button>
          </div>
        ))}
      </Card>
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
