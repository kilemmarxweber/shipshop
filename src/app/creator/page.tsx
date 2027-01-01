"use client";

/**
 * « Studio créateur », comme l'application : lancer un live (la préparation est
 * sur la page suivante) et les cadeaux reçus.
 */
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { usePageBack } from "@/components/back-nav-context";
import { BagArt, GiftArt } from "@/components/creator/live-art";
import { useGrowthLive } from "@/components/creator/use-growth-live";
import { PageLoader } from "@/components/page-loader";
import { fetchJson } from "@/lib/fetch-json";
import { statusWord } from "@/lib/status-words";
import { formatMoney } from "@/lib/utils";

type GiftRow = { id: string; kind: string; amountCents: number; from: { name: string } };

const HERO_BUTTON =
  "flex min-h-[52px] items-center justify-center rounded-full bg-[#1A0D03] px-4 text-base font-extrabold text-white no-underline transition active:scale-[0.99]";

export default function CreatorStudioPage() {
  const { session, isPending, ready, me, activeLive, canGoLive } = useGrowthLive();
  usePageBack({ fallbackHref: "/profile" });
  const [gifts, setGifts] = useState<GiftRow[]>([]);

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    void fetchJson<{ received?: GiftRow[] }>("/api/growth/gifts").then(({ data }) => setGifts(data?.received ?? []));
  }, [userId]);

  if (isPending || (session && !ready)) return <PageLoader />;
  if (!session) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted-foreground">
        Connecte-toi pour le studio créateur.
      </p>
    );
  }

  const badges = (me?.badges ?? []).filter((badge) => badge.active);
  /** Badge Influenceur (ou propriétaire de la plateforme) : tout est ouvert. */
  const monetised = Boolean(me?.isPlatformOwner) || badges.some((badge) => badge.kind === "INFLUENCER");

  const hero = activeLive
    ? {
        title: activeLive.status === "PAUSED" ? "Live en pause" : "Tu es en direct",
        text: activeLive.title,
        action: activeLive.status === "PAUSED" ? "Reprendre" : "Ouvrir",
        href: `/live/${activeLive.id}`,
      }
    : canGoLive
      ? {
          title: "Lance un live",
          text: "Montre tes articles, vends en direct.",
          action: "Préparer mon live",
          href: "/creator/live",
        }
      : {
          title: "Lance un live",
          text: "Le live est ouvert aux vendeurs : crée ton Business pour montrer tes articles.",
          action: "Créer mon Business",
          href: "/onboarding",
        };

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col px-3 pt-2 pb-4 sm:px-4 min-[900px]:max-w-[1024px]">
      {badges.length ? (
        <div className="flex flex-wrap justify-end gap-1.5">
          {badges.map((badge) => (
            <span key={badge.kind} className="rounded-full bg-[#FFD0A6] px-3.5 py-1.5 text-[13px] font-extrabold text-[#1A0D03]">
              {badge.kind === "INFLUENCER" ? "Influenceur" : "Actif"}
            </span>
          ))}
        </div>
      ) : null}
      <h1 className="mt-2 font-heading text-[30px] leading-9 font-bold">Studio créateur</h1>
      {canGoLive || monetised ? (
        <p className="mt-1.5 flex items-center gap-2 text-[13px] leading-[18px] font-semibold text-muted-foreground">
          <CircleCheck aria-hidden className="size-[18px] shrink-0 fill-[#00C853] text-background" />
          {monetised ? "Live, cadeaux et pub activés" : "Live activé · pub rémunérée avec le badge Influenceur"}
        </p>
      ) : null}
      {me && !me.kycApproved && !me.isPlatformOwner ? (
        <Link href="/kyc" className="mt-1.5 text-[13px] font-bold text-primary">
          Vérifie ton identité pour monétiser
        </Link>
      ) : null}

      <div className="mt-3.5 flex flex-col gap-2.5 min-[900px]:flex-row min-[900px]:items-start">
        <section className="flex min-h-[390px] min-w-0 flex-col gap-3.5 rounded-[28px] bg-[#FF6B00] p-[18px] text-[#1A0D03] [@media(max-height:700px)]:min-h-0 [@media(max-height:700px)]:gap-2 min-[900px]:min-h-[440px] min-[900px]:flex-[3]">
          <div className="grid flex-1 place-items-center">
            <BagArt waves className="h-auto w-full max-w-[340px] [@media(max-height:700px)]:max-w-[190px]" />
          </div>
          <div>
            <h2 className="font-heading text-[30px] leading-[35px] font-bold">{hero.title}</h2>
            <p className="mt-1 text-[15px] leading-5 font-semibold">{hero.text}</p>
          </div>
          <Link href={hero.href} className={HERO_BUTTON}>
            {hero.action}
          </Link>
        </section>

        <section className="min-w-0 rounded-3xl bg-[#1C1C1E] p-[18px] text-white min-[900px]:flex-[2]">
          <div className="flex items-center gap-4">
            <GiftArt className="size-[52px] shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="font-heading text-lg font-bold">Cadeaux reçus</h2>
              {gifts.length === 0 ? (
                <p className="mt-1 text-[13px] leading-[18px] text-[#BDBDC2]">
                  Aucun pour l’instant. Tes fans peuvent t’en envoyer pendant tes lives.
                </p>
              ) : null}
            </div>
          </div>
          {gifts.length ? (
            <ul className="mt-2.5">
              {gifts.map((gift) => (
                <li key={gift.id} className="flex min-h-[34px] items-center justify-between gap-2.5 text-[13px] font-semibold">
                  <span className="min-w-0 truncate">
                    {gift.from.name} · {statusWord("gift", gift.kind)}
                  </span>
                  <span className="shrink-0 font-extrabold text-[#00C853]">{formatMoney(gift.amountCents)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </div>
  );
}
