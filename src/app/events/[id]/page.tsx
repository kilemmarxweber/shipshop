"use client";

import { AuthInline } from "@/components/auth-inline";
import { useLeaveGuard, usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { LiveEntry } from "@/components/events/live-entry";
import { EventWhen } from "@/components/events/event-when";
import type { LiveInfo } from "@/components/events/live-types";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/money";
import {
    clearPaymentIdempotencyKey,
    fetchPaymentJson,
    paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import { eventWhen } from "@/lib/events/when";
import { eventPosterUrl } from "@/lib/tickets/posters";
import { usePartnerAccount } from "@/lib/use-work-account";
import { notifyWalletUpdated } from "@/lib/wallet-events";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type EventDetail = {
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
  venue: string;
  city: string;
  currency: string;
  status: string;
  organizerKind: string;
  organizerName: string;
  startsAt: string;
  endsAt: string;
  liveEnabled?: boolean;
  over?: boolean;
  accessNote: string | null;
  ticketTypes: {
    id: string;
    name: string;
    description: string;
    priceCents: number;
    remaining: number;
  }[];
};

export default function EventPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const partner = usePartnerAccount();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<LiveInfo | null>(null);

  usePageBack({ fallbackHref: "/discover" });
  useLeaveGuard({ busy });

  useEffect(() => {
    fetchJson<{ event?: EventDetail; error?: string }>(`/api/events/${id}`)
      .then(({ res, data }) => {
        if (!res.ok || !data?.event) {
          setError(data?.error ?? "Introuvable");
          return;
        }
        setEvent(data.event);
        setTypeId(data.event.ticketTypes[0]?.id ?? null);
      })
      .catch(() => setError("Introuvable"));
  }, [id]);

  const userId = session?.user?.id ?? null;
  useEffect(() => {
    void fetchJson<LiveInfo>(`/api/events/${id}/live`)
      .then(({ res, data }) => setLive(res.ok ? data : null))
      .catch(() => {});
  }, [id, userId]);

  async function buy() {
    if (!event || !typeId) return;
    if (!session?.user) {
      toast.error("Connecte-toi pour acheter");
      return;
    }
    if (!accepted) {
      toast.error(t("tickets.acceptPolicy"));
      return;
    }
    setBusy(true);
    const key = paymentIdempotencyKey(`ticket:${event.id}:${typeId}`);
    try {
      const { res, data } = await fetchPaymentJson<{
        error?: string;
        tickets?: { id: string }[];
      }>(`/api/events/${event.id}/checkout`, {
        method: "POST",
        idempotencyKey: key,
        replayScope: "TICKET",
        pin: {
          title: "Acheter le billet",
          amounts: [
            {
              currency: event.currency,
              cents: event.ticketTypes.find((type) => type.id === typeId)?.priceCents ?? 0,
            },
          ],
        },
        body: JSON.stringify({
          ticketTypeId: typeId,
          qty: 1,
          acceptedNonRefundable: true,
        }),
      });
      setBusy(false);
      if (!res.ok) {
        toast.error(data?.error ?? "Achat impossible");
        return;
      }
      clearPaymentIdempotencyKey(`ticket:${event.id}:${typeId}`);
      notifyWalletUpdated();
      const first = data.tickets?.[0]?.id;
      toast.success("Billet acheté");
      router.push(first ? `/tickets/${first}` : "/tickets");
    } catch (err) {
      setBusy(false);
      toast.error(err instanceof Error ? err.message : "Achat impossible");
    }
  }

  if (!event && !error) return <PageLoader />;
  if (error || !event) {
    return (
      <p className="px-4 py-10 text-center text-sm text-muted-foreground">
        {error}
      </p>
    );
  }

  const onSale = event.status === "ON_SALE";
  const poster = eventPosterUrl(event.imageUrl, event.id);

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <div className="relative mb-4 overflow-hidden rounded-2xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={poster}
          alt=""
          className="aspect-[16/10] w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/70">
            {event.organizerKind === "ARTIST" ? "Artiste" : "Organisation"} ·{" "}
            {event.organizerName}
          </p>
          <h1 className="font-heading text-2xl font-bold text-white">
            {event.title}
          </h1>
        </div>
      </div>
      <p className="sr-only">
        {event.organizerKind === "ARTIST" ? "Artiste" : "Organisation"} ·{" "}
        {event.organizerName}
      </p>
      <h1 className="sr-only">{event.title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {event.venue}, {event.city}
      </p>
      <EventWhen
        startsAt={event.startsAt}
        endsAt={event.endsAt}
        live={!event.over && (event.liveEnabled || live?.enabled)}
      />
      {event.description ? (
        <p className="mt-3 whitespace-pre-wrap text-sm">{event.description}</p>
      ) : null}
      {event.accessNote ? (
        <p className="mt-2 text-sm text-muted-foreground">{event.accessNote}</p>
      ) : null}
      <LiveEntry info={live} />

      {event.over ? (
        <div className="mt-5 rounded-2xl border border-border bg-surface p-3 text-center">
          <p className="text-sm font-bold">Événement terminé : les billets ne sont plus en vente.</p>
          <Link href="/tickets" className="mt-2 block text-sm text-primary">
            {t("tickets.myTickets")}
          </Link>
        </div>
      ) : (
      <>
      <div className="mt-5 space-y-2">
        {event.ticketTypes.map((type) => (
          <button
            key={type.id}
            type="button"
            onClick={() => setTypeId(type.id)}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left ${
              typeId === type.id
                ? "border-primary bg-primary/10"
                : "border-border"
            }`}
          >
            <span>
              <span className="block font-medium">{type.name}</span>
              <span className="text-xs text-muted-foreground">
                {type.remaining > 0
                  ? `${type.remaining} restants`
                  : t("tickets.soldOut")}
              </span>
            </span>
            <span className="font-semibold">
              {formatMoney(type.priceCents, event.currency)}
            </span>
          </button>
        ))}
      </div>

      {/* Partenaire de livraison : il voit l'événement, sans billet à acheter. */}
      {partner ? null : (
      <>
      <label className="mt-4 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
          className="mt-1"
        />
        <span>{t("tickets.nonRefundable")}</span>
      </label>

      <p className="mt-3 text-center text-sm font-semibold">
        {event.liveEnabled || live?.enabled ? "Direct" : "Début"} : {eventWhen(event.startsAt)}
      </p>

      {!session?.user ? (
        <div className="mt-4">
          <AuthInline />
        </div>
      ) : (
        <Button
          className="mt-4 w-full"
          disabled={busy || !onSale || !typeId}
          onClick={() => void buy()}
        >
          {t("tickets.buy")}
        </Button>
      )}
      <Link
        href="/tickets"
        className="mt-3 block text-center text-sm text-primary"
      >
        {t("tickets.myTickets")}
      </Link>
      </>
      )}
      </>
      )}
    </div>
  );
}
