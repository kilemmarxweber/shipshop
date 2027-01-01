"use client";

/**
 * Avant le live, comme l'application : l'aperçu de la caméra (personne ne le
 * voit), le titre, les articles à montrer, les invités, puis « Lancer le live ».
 */
import { Loader2, Plus, Radio, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useBackLevel, usePageBack } from "@/components/back-nav-context";
import { BagArt } from "@/components/creator/live-art";
import { useGrowthLive } from "@/components/creator/use-growth-live";
import { PageLoader } from "@/components/page-loader";
import { fetchJson } from "@/lib/fetch-json";
import { setShowcase } from "@/lib/live-showcase";
import { useRequireSession } from "@/lib/use-require-session";
import { cn, formatMoney } from "@/lib/utils";
import { mediaCoverUrl } from "@/lib/media";

const MAX_PICKS = 20;
const GO =
  "flex min-h-[54px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-[#FF6B00] px-4 text-base font-extrabold text-[#1A0D03] disabled:cursor-default disabled:opacity-50";
const ROW = "flex min-h-[58px] w-full items-center gap-3 rounded-2xl bg-[#232325] px-3.5 py-2 text-left";

type Row = { id: string; title: string; images?: string[]; priceCents: number; currency?: string };

export default function PrepareLivePage() {
  const router = useRouter();
  const { allowed } = useRequireSession();
  const { ready, shops, canGoLive } = useGrowthLive();
  usePageBack({ fallbackHref: "/creator" });

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camera, setCamera] = useState(false);
  const [title, setTitle] = useState("");
  const [allowGuests, setAllowGuests] = useState(false);
  const [pickedShopId, setPickedShopId] = useState<string | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  useBackLevel(picking, () => setPicking(false));

  const shop = shops.find((row) => row.id === pickedShopId) ?? shops[0] ?? null;
  const shopId = shop?.id ?? "";
  const show = Boolean(allowed && ready && canGoLive);

  /** La page du live ouvre la caméra à son tour : l'aperçu la rend avant. */
  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCamera(false);
  }

  // Page quittée : elle reste en mémoire, le bouton doit être prêt au retour.
  useEffect(
    () => () => {
      setBusy(false);
      setPicking(false);
    },
    [],
  );

  useEffect(() => {
    if (!show) return;
    let alive = true;
    void navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((stream) => {
        if (!alive || !videoRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        setCamera(true);
      })
      // Refus ou pas de caméra : le dessin reste.
      .catch(() => undefined);
    return () => {
      alive = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [show]);

  useEffect(() => {
    if (!shopId) return;
    let alive = true;
    void fetchJson<{ products?: Row[] }>(`/api/products?shopId=${encodeURIComponent(shopId)}&limit=40`).then(
      ({ data }) => {
        if (alive) setRows(data?.products ?? []);
      },
    );
    return () => {
      alive = false;
    };
  }, [shopId]);

  useEffect(() => {
    if (ready && allowed && !canGoLive) router.replace("/creator");
  }, [ready, allowed, canGoLive, router]);

  if (!show) return <PageLoader />;

  const chosen = picks.flatMap((id) => rows?.find((row) => row.id === id) ?? []);

  function close() {
    stopCamera();
    if (window.history.length > 1) router.back();
    else router.replace("/creator");
  }

  function toggle(id: string) {
    setPicks((list) =>
      list.includes(id) ? list.filter((item) => item !== id) : list.length < MAX_PICKS ? [...list, id] : list,
    );
  }

  async function start() {
    const name = title.trim() || "Live shopping";
    if (busy || !shop || name.length < 2) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ live?: { id: string }; error?: string }>("/api/growth/lives", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: name,
        allowGuests,
        shopId: shop.id,
        ...(chosen[0] ? { productId: chosen[0].id } : {}),
      }),
    });
    if (!res.ok || !data?.live) {
      setBusy(false);
      toast.error(data?.error ?? "Live impossible");
      return;
    }
    setShowcase(data.live.id, chosen.map((row) => row.id));
    stopCamera();
    setTitle("");
    setPicks([]);
    setAllowGuests(false);
    router.replace(`/live/${data.live.id}`);
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black">
      <div className="relative mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col overflow-hidden bg-[#FFD0A6]">
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={cn("absolute inset-0 size-full -scale-x-100 object-cover", !camera && "invisible")}
        />
        <div className="relative flex items-center justify-between gap-2.5 px-3 pt-[max(0.65rem,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-[#1A0D03] text-white"
          >
            <X aria-hidden className="size-6" />
          </button>
          <span className="rounded-full bg-[#1A0D03] px-3.5 py-2 text-xs font-bold text-white">
            Aperçu, personne ne te voit
          </span>
        </div>

        {/* Tant que la caméra n'est pas autorisée : le dessin, posé sur le panneau. */}
        <div className="relative flex min-h-0 flex-1 items-end justify-center">
          {camera ? null : (
            <>
              <div className="absolute inset-x-0 -bottom-8 h-[84px] bg-[#FF6B00]" />
              <BagArt className="relative mb-5 h-auto max-h-full w-[min(70%,300px)]" />
            </>
          )}
        </div>

        <div className="relative max-h-[68%] shrink-0 space-y-2.5 overflow-y-auto rounded-t-[28px] bg-[#121212] px-3 pt-[18px] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white">
          {shops.length > 1 || shops.some((row) => row.promo) ? (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Business présenté">
              {shops.map((row) => {
                const on = row.id === shop?.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setPickedShopId(row.id);
                      setPicks([]);
                      setRows(null);
                    }}
                    className={cn(
                      "max-w-full cursor-pointer truncate rounded-full border px-3.5 py-2 text-xs font-extrabold",
                      on ? "border-[#FFD0A6] bg-[#FFD0A6] text-[#1A0D03]" : "border-[#3A3A3C]",
                    )}
                  >
                    {row.promo ? `${row.name} · commission` : row.name}
                  </button>
                );
              })}
            </div>
          ) : null}

          <label className="block">
            <span className="block px-0.5 text-[13px] font-bold">Titre de ton live</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="Ex. Arrivage de sacs"
              className="mt-1.5 h-[50px] w-full rounded-2xl border border-[#6E6E73] bg-black px-4 text-[15px] text-white outline-none placeholder:text-[#8E8E93] focus:border-[#FF6B00]"
            />
          </label>

          <button type="button" onClick={() => setPicking(true)} className={cn(ROW, "cursor-pointer")}>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-extrabold">Articles à montrer</span>
              <span className="block truncate text-xs text-[#BDBDC2]">
                {chosen.length
                  ? `${chosen.length} choisi${chosen.length > 1 ? "s" : ""} · ${chosen.map((row) => row.title).join(", ")}`
                  : "Choisis-les dans ton Business"}
              </span>
            </span>
            <Plus aria-hidden className="size-7 shrink-0 text-[#FF8A3D]" />
          </button>

          <div className={ROW}>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-extrabold">Inviter sur scène</span>
              <span className="block text-xs text-[#BDBDC2]">Les spectateurs peuvent te rejoindre</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={allowGuests}
              aria-label="Inviter sur scène"
              onClick={() => setAllowGuests((on) => !on)}
              className={cn(
                "relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition",
                allowGuests ? "bg-[#FF6B00]" : "bg-[#6E6E73]",
              )}
            >
              <span
                className={cn(
                  "absolute top-1 left-1 size-5 rounded-full bg-white transition-transform",
                  allowGuests && "translate-x-5",
                )}
              />
            </button>
          </div>

          <button type="button" disabled={busy || !shop || title.trim().length === 1} onClick={() => void start()} className={GO}>
            {busy ? (
              <Loader2 aria-label="Ouverture du live" className="size-5 animate-spin" />
            ) : (
              <>
                <Radio aria-hidden className="size-[22px]" />
                Lancer le live
              </>
            )}
          </button>
        </div>

        {picking ? (
          <div className="absolute inset-0 z-10 flex flex-col justify-end bg-black/60 text-white">
            <button type="button" aria-label="Fermer la liste" className="min-h-0 flex-1" onClick={() => setPicking(false)} />
            <div className="flex max-h-[75%] flex-col gap-2 rounded-t-[28px] bg-[#121212] p-3.5">
              <h2 className="text-lg font-extrabold">Articles à montrer</h2>
              <p className="text-xs text-[#BDBDC2]">Le premier choisi s’affiche dans le live.</p>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto py-1">
                {rows === null ? (
                  <Loader2 aria-label="Chargement" className="mx-auto size-6 animate-spin text-[#FF6B00]" />
                ) : !rows.length ? (
                  <p className="text-[13px] text-[#BDBDC2]">Aucun article en vente pour l’instant.</p>
                ) : (
                  rows.map((row) => {
                    const rank = picks.indexOf(row.id);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        role="checkbox"
                        aria-checked={rank >= 0}
                        aria-label={row.title}
                        onClick={() => toggle(row.id)}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl bg-[#232325] p-2 text-left"
                      >
                        {mediaCoverUrl(row.images ?? []) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={mediaCoverUrl(row.images ?? []) ?? undefined} alt="" className="size-[52px] shrink-0 rounded-[10px] object-cover" />
                        ) : (
                          <span className="size-[52px] shrink-0 rounded-[10px] bg-[#3A3A3C]" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm leading-snug font-extrabold">{row.title}</span>
                          <span className="block text-[13px] font-extrabold text-[#00C853]">
                            {formatMoney(row.priceCents, row.currency)}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-full border-2 text-[13px] font-extrabold text-[#1A0D03]",
                            rank >= 0 ? "border-[#FF6B00] bg-[#FF6B00]" : "border-[#6E6E73]",
                          )}
                        >
                          {rank >= 0 ? rank + 1 : null}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <button type="button" onClick={() => setPicking(false)} className={GO}>
                Terminé
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
