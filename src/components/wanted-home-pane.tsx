"use client";

/**
 * Accueil « Je cherche » (port de `WantedHomePane` mobile) : bandeau, mode
 * d'emploi, mes demandes, offres reçues, puis le marché de la demande.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  CirclePlus,
  PencilLine,
  Search,
  ShieldCheck,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { MediaThumb } from "@/components/media-thumb";
import type { WantedListItem } from "@/components/wanted-card";
import { WantedMarket } from "@/components/wanted-market";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import { WANTED_UPDATED_EVENT } from "@/lib/wanted-list-events";

type Offer = {
  id: string;
  priceCents: number;
  images: string[];
  condition?: string | null;
  status?: string | null;
  shop?: { id: string; name: string } | null;
  seller?: { name: string | null } | null;
};

type Row = WantedListItem & {
  status?: string | null;
  quantity?: number | null;
  /** Demandes ouvertes, puis personnes intéressées, pour le même article. */
  requestCount?: number;
  interestCount?: number;
  offers?: Offer[];
};

const STEPS: { Icon: LucideIcon; title: string; text: string }[] = [
  { Icon: PencilLine, title: "Publie", text: "Photo, budget et quartier" },
  { Icon: Tag, title: "Reçois des offres", text: "Les vendeurs te répondent" },
  { Icon: ShieldCheck, title: "Choisis", text: "Paiement protégé dans l’app" },
];

const CARD = "flex items-start gap-3 rounded-[22px] border border-border bg-card p-3.5";
const META = "text-[13px] font-medium leading-[18px] text-muted-foreground";
const TITLE = "text-[15.5px] font-bold text-foreground";

function statusLabel(status?: string | null) {
  if (!status || status === "OPEN") return "Ouverte";
  if (status === "MATCHED") return "Trouvée";
  if (status === "EXPIRED") return "Expirée";
  return "Fermée";
}

const conditionLabel = (condition?: string | null) =>
  condition === "NEW_SHOP" ? "Neuf" : "Occasion";

const offerCount = (row: Row) => row._count?.offers ?? row.offers?.length ?? 0;

const plural = (n: number) => (n > 1 ? "s" : "");

function Cover({ src, Icon = Search }: { src?: string; Icon?: LucideIcon }) {
  return (
    <span className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-muted">
      {src ? (
        <MediaThumb src={src} className="size-full object-cover" />
      ) : (
        <Icon aria-hidden className="size-6 text-muted-foreground" />
      )}
    </span>
  );
}

function SectionHead({
  title,
  count,
  all,
  onToggle,
}: {
  title: string;
  count?: number;
  all?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pt-1">
      <h2 className="text-[17px] font-extrabold">
        {title}
        {count ? <span className="text-primary"> · {count}</span> : null}
      </h2>
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          className="cursor-pointer text-[13px] font-semibold text-muted-foreground hover:text-foreground"
        >
          {all ? "Réduire" : "Voir tout"} ›
        </button>
      ) : null}
    </div>
  );
}

export function WantedHomePane({
  highlightedId,
}: {
  highlightedId?: string | null;
}) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const myId = session?.user.id;
  const [ownRows, setOwnRows] = useState<Row[]>([]);
  const [showAllMine, setShowAllMine] = useState(false);
  const [showAllOffers, setShowAllOffers] = useState(false);

  // Mes demandes et leurs offres ne sont que dans `?mine=1`.
  useEffect(() => {
    if (!myId) return;
    let stop = false;
    async function pull() {
      const { data } = await fetchJson<{ requests?: Row[] }>("/api/wanted?mine=1");
      if (!stop && data?.requests) setOwnRows(data.requests);
    }
    void pull();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 8000);
    const refresh = () => void pull();
    window.addEventListener(WANTED_UPDATED_EVENT, refresh);
    return () => {
      stop = true;
      window.clearInterval(timer);
      window.removeEventListener(WANTED_UPDATED_EVENT, refresh);
    };
  }, [myId]);

  // Les ouvertes d'abord ; les autres (trouvées, expirées, fermées) suivent.
  const isOpen = (row: Row) => !row.status || row.status === "OPEN";
  const all = myId ? ownRows : [];
  const open = all.filter(isOpen);
  const mine = [...open, ...all.filter((row) => !isOpen(row))];
  const shownMine = showAllMine ? mine : open.slice(0, 2);
  const offers = open.flatMap((request) =>
    (request.offers ?? [])
      .filter((offer) => offer.status !== "DECLINED")
      .map((offer) => ({ request, offer })),
  );
  async function contact(request: Row, offer: Offer) {
    if (offer.shop?.id) {
      const { data } = await fetchJson<{ conversation?: { id: string } }>(
        "/api/conversations",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shopId: offer.shop.id,
            wantedRequestId: request.id,
          }),
        },
      ).catch(() => ({ data: null }));
      if (data?.conversation?.id) {
        router.push(`/messages/${data.conversation.id}`);
        return;
      }
    }
    router.push(`/wanted/${request.id}`);
  }

  return (
    <div className="wanted-pane tablet-grow mx-auto flex w-full max-w-2xl flex-col gap-3.5 pb-6 text-foreground">
      <section className="flex flex-col items-center rounded-[26px] bg-gradient-to-tr from-[#FF7A3D] via-[#FF5A1F] to-[#9A3412] px-[22px] pt-[26px] pb-5 text-center text-white shadow-[0_10px_28px_rgba(255,90,31,0.28)]">
        <Search aria-hidden className="mb-3 size-8" />
        <p className="text-[22px] font-extrabold leading-7">
          Tu ne trouves pas
          <br />
          ce que tu veux ?
        </p>
        <p className="mt-2 mb-4 text-[13.5px] font-medium leading-[19px] text-white/90">
          Publie ton besoin : les vendeurs
          <br />
          te font des offres. C’est gratuit.
        </p>
        <Link
          href="/wanted/new"
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-4 text-[15px] font-extrabold text-[#111722] no-underline transition active:scale-[0.985]"
        >
          <CirclePlus aria-hidden className="size-[18px] text-[#FF5A1F]" />
          Publier un besoin
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </section>

      {mine.length === 0 ? (
        <ol className="grid grid-cols-3 gap-2 rounded-[20px] border border-border bg-card p-3">
          {STEPS.map(({ Icon, title, text }, index) => (
            <li key={title} className="flex flex-col items-center gap-1 text-center">
              <span className="relative grid size-10 place-items-center rounded-full bg-[#FF5A1F]/15">
                <Icon aria-hidden className="size-[18px] text-[#FF5A1F]" />
                <span className="absolute -top-[3px] -right-[3px] grid size-4 place-items-center rounded-full bg-[#FF5A1F] text-[10px] font-black text-white">
                  {index + 1}
                </span>
              </span>
              <span className="text-[12.5px] font-extrabold">{title}</span>
              <span className="text-[11px] leading-[14px] text-muted-foreground">
                {text}
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      <SectionHead
        title="Mes demandes"
        all={showAllMine}
        onToggle={
          mine.length > shownMine.length || showAllMine
            ? () => setShowAllMine((value) => !value)
            : undefined
        }
      />
      {mine.length === 0 ? (
        <div className={CARD}>
          <Cover />
          <div className="min-w-0 flex-1">
            <p className={TITLE}>Aucune demande pour l’instant</p>
            <p className={META}>
              Ta première demande apparaîtra ici, avec les offres reçues.
            </p>
          </div>
        </div>
      ) : shownMine.length === 0 ? (
        <p className={META}>
          Aucune demande ouverte. Touche « Voir tout » pour revoir les anciennes.
        </p>
      ) : (
        shownMine.map((row) => {
          const count = offerCount(row);
          const others = Math.max(0, (row.requestCount ?? 0) - 1);
          const interested = row.interestCount ?? 0;
          return (
            <Link
              key={row.id}
              href={`/wanted/${row.id}`}
              className={cn(CARD, "no-underline", row.id === highlightedId && "border-trust")}
            >
              <Cover src={row.images[0]} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn(TITLE, "truncate")}>{row.title}</span>
                <span className={cn(META, "truncate")}>
                  {conditionLabel(row.condition)} • Budget max{" "}
                  {formatMoney(row.budgetCents, row.currency)}
                </span>
                {isOpen(row) && (others > 0 || interested > 0) ? (
                  <span className={META}>
                    {[
                      others > 0 ? `${others} autre${plural(others)} demande${plural(others)}` : "",
                      interested > 0 ? `${interested} intéressé${plural(interested)}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
                <span className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-bold",
                      isOpen(row) ? "bg-trust/15 text-trust" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {statusLabel(row.status)} • {count} offre{plural(count)}
                  </span>
                  <ChevronRight aria-hidden className="size-[18px] text-muted-foreground" />
                </span>
              </span>
            </Link>
          );
        })
      )}

      <SectionHead
        title="Offres reçues"
        count={offers.length}
        all={showAllOffers}
        onToggle={
          offers.length > 3 ? () => setShowAllOffers((value) => !value) : undefined
        }
      />
      {offers.length === 0 ? (
        <div className={CARD}>
          <Cover Icon={Tag} />
          <div className="min-w-0 flex-1">
            <p className={TITLE}>Pas encore d’offre</p>
            <p className={META}>
              Quand un vendeur répond à ta demande, son offre arrive ici et tu
              reçois une notification.
            </p>
          </div>
        </div>
      ) : (
        (showAllOffers ? offers : offers.slice(0, 3)).map(({ request, offer }) => (
          <div key={`${request.id}:${offer.id}`} className={CARD}>
            <Cover src={offer.images?.[0] ?? request.images[0]} Icon={Tag} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className={cn(META, "truncate")}>
                Proposé par{" "}
                <span className={TITLE}>
                  {offer.shop?.name ?? offer.seller?.name ?? "Vendeur"}
                </span>
              </p>
              <p className={cn(META, "truncate")}>
                {formatMoney(offer.priceCents, request.currency)} •{" "}
                {conditionLabel(offer.condition)}
              </p>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void contact(request, offer)}
                  className="cursor-pointer rounded-full border border-border bg-muted px-3.5 py-2 text-[12.5px] font-bold"
                >
                  Contacter
                </button>
                <Link
                  href={`/wanted/${request.id}`}
                  className="text-[13px] font-semibold text-muted-foreground no-underline"
                >
                  Voir ›
                </Link>
              </div>
            </div>
          </div>
        ))
      )}

      <WantedMarket />
    </div>
  );
}
