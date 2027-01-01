"use client";

import type { BadgeRow } from "@/components/growth/account-badges";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { useEffect, useState } from "react";

type GrowthMe = {
  badges?: BadgeRow[];
  kycApproved?: boolean;
  isPlatformOwner?: boolean;
  canGoLive?: boolean;
  liveShops?: { id: string; name: string }[];
  /** ShopCreator : Business d'autres vendeurs qui acceptent ce compte en live. */
  creatorShops?: { id: string; name: string }[];
};

type LiveRow = { id: string; title: string; status?: string; user?: { id: string } };

export type LiveShopChoice = { id: string; name: string; promo: boolean };

/** Ce qu'il faut au studio et à la préparation d'un live. */
export function useGrowthLive() {
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;
  const [me, setMe] = useState<GrowthMe | null>(null);
  const [lives, setLives] = useState<LiveRow[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void Promise.all([
      fetchJson<GrowthMe>("/api/growth/me"),
      fetchJson<{ lives?: LiveRow[] }>("/api/growth/lives"),
    ])
      .then(([growth, list]) => {
        if (!alive) return;
        if (growth.res.ok && growth.data) setMe(growth.data);
        setLives(list.data?.lives ?? []);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
      // Page quittée puis revue : ne pas reproposer un live terminé entre-temps.
      setLives([]);
    };
  }, [userId]);

  // Live ouvert à tous les vendeurs ; un promoteur accepté diffuse le catalogue du Business.
  const own = me?.liveShops ?? [];
  const promo = (me?.creatorShops ?? []).filter((row) => !own.some((item) => item.id === row.id));
  const shops: LiveShopChoice[] = [
    ...own.map((row) => ({ ...row, promo: false })),
    ...promo.map((row) => ({ ...row, promo: true })),
  ];
  // Mon live en cours seulement (pas celui d'un autre vendeur).
  const activeLive = lives.find(
    (row) => row.user?.id === userId && (row.status === "LIVE" || row.status === "PAUSED"),
  );
  return { session, isPending, ready, me, shops, activeLive, canGoLive: Boolean(me?.canGoLive) || promo.length > 0 };
}
