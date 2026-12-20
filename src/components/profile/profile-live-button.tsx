"use client";

import { AccessPointIcon, type FeedLive } from "@/components/feed-live-badge";
import { useI18n } from "@/components/i18n-provider";
import { fetchJson } from "@/lib/fetch-json";
import { compactCount } from "@/lib/growth/challenge-look";
import { notifyOpenLivesChanged, useOpenLives } from "@/lib/growth/use-open-lives";
import { Eye, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

/** Mon live en cours, même en pause pendant que d'autres sont en direct. */
function myOpenLive(lives: FeedLive[] | undefined, userId: string) {
  return lives?.find((row) => row.user?.id === userId && row.status !== "ENDED");
}

/**
 * Badge LIVE rouge du profil vendeur, comme sur « Pour toi » : lance le live
 * de la boutique. Live déjà en cours : on y retourne (en créer un autre
 * arrêterait le premier).
 */
export function ProfileLiveButton({
  userId,
  shop,
}: {
  userId: string;
  shop: { id: string; name: string };
}) {
  const router = useRouter();
  const { locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const current = myOpenLive(useOpenLives(), userId);

  async function press() {
    if (busy) return;
    setBusy(true);
    // État à jour : le live a pu commencer ou finir depuis l'affichage.
    const fresh = await fetchJson<{ lives?: FeedLive[]; error?: string }>(
      `/api/growth/lives?t=${Date.now()}`,
      { cache: "no-store" },
    );
    let id = myOpenLive(fresh.data?.lives, userId)?.id;
    let error = fresh.res.ok ? null : fresh.data?.error;
    if (fresh.res.ok && !id) {
      const created = await fetchJson<{ live?: { id: string }; error?: string }>(
        "/api/growth/lives",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shopId: shop.id,
            title: `Live ${shop.name}`.slice(0, 80),
          }),
        },
      );
      id = created.res.ok ? created.data?.live?.id : undefined;
      error = created.data?.error;
      if (id) notifyOpenLivesChanged();
    }
    if (!id) {
      setBusy(false);
      toast.error(error ?? "Impossible de lancer le live.");
      return;
    }
    router.push(`/live/${id}`);
  }

  return (
    <button
      type="button"
      onClick={() => void press()}
      disabled={busy}
      aria-label={current ? "Retourner à mon live" : "Lancer un live"}
      aria-busy={busy || undefined}
      // Zone de clic plus haute que le badge.
      className="ss-press relative flex cursor-pointer items-center gap-1 self-center rounded-[10px] bg-[#FF453A] px-[9px] py-1.5 text-[11px] leading-[14px] font-extrabold tracking-[0.3px] text-white outline-none after:absolute after:-inset-2.5 hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-70"
    >
      {busy ? (
        <Loader2 aria-hidden className="size-[13px] animate-spin" />
      ) : (
        <AccessPointIcon className="size-[13px] shrink-0" />
      )}
      LIVE
      {current ? (
        <>
          <Eye aria-hidden className="size-3 shrink-0" />
          <span className="tabular-nums">
            {compactCount(current.viewerCount ?? current.viewerPeak ?? 0, locale)}
          </span>
        </>
      ) : null}
    </button>
  );
}
