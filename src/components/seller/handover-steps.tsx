"use client";

import { mediaCoverUrl } from "@/lib/media";

import { Reveal, SuccessBurst } from "@/components/motion/success-burst";
import { ShipButton } from "@/components/ship-button";
import {
  pickedProof,
  readHandoverProof,
  sendHandover,
  type HandoverItem,
  type HandoverProof,
} from "@/lib/handover-client";
import { haptic } from "@/lib/motion";
import { ChevronRight, CircleX, Info, Loader2, Package } from "lucide-react";
import { useRef, useState } from "react";

/** Le vendeur enchaîne les remises : plus court que l'accueil d'un compte. */
const REVEAL_AT = 800;
const CTA_AT = 1050;

type PickPhase = {
  kind: "pick";
  proof: HandoverProof;
  shopName: string | null;
  items: HandoverItem[];
};

type HandoverPhase =
  | { kind: "idle" }
  | { kind: "checking" }
  | PickPhase
  | {
      kind: "done";
      orderId: string;
      title: string;
      buyerName: string | null;
      remaining: number;
      /** Articles du même QR encore à remettre (choisis dans la liste). */
      next: PickPhase | null;
    }
  | { kind: "notice"; title: string; text: string; orderId?: string }
  | { kind: "error"; message: string };

/** Étapes d'une remise, communes au scan et au code saisi. */
export function useHandover(onChanged: (orderId?: string) => void) {
  const [phase, setPhase] = useState<HandoverPhase>({ kind: "idle" });
  // La caméra renvoie le même QR plusieurs fois par seconde.
  const lock = useRef(false);

  async function send(proof: HandoverProof, list?: PickPhase) {
    if (lock.current) return;
    lock.current = true;
    setPhase({ kind: "checking" });
    const result = await sendHandover(proof).catch(() => ({
      kind: "error" as const,
      message: "La remise n’a pas pu être validée. Réessaie.",
    }));
    lock.current = false;
    if (result.kind === "pick") {
      setPhase({ ...result, proof });
      return;
    }
    if (result.kind === "error") {
      haptic("error");
      setPhase(result);
      return;
    }
    if (result.kind === "done") {
      const items = (list?.items ?? []).filter((item) => item.id !== result.orderId);
      setPhase({ ...result, next: list && items.length > 0 ? { ...list, items } : null });
    } else {
      setPhase(result);
    }
    onChanged(result.orderId);
  }

  return {
    phase,
    submit(raw: string, from: "camera" | "typed") {
      if (!raw.trim() || lock.current) return;
      const proof = readHandoverProof(raw, from);
      if ("error" in proof) {
        haptic("error");
        setPhase({ kind: "error", message: proof.error });
        return;
      }
      void send(proof);
    },
    choose(list: PickPhase, orderId: string) {
      void send(pickedProof(list.proof, orderId), list);
    },
    show: setPhase,
    reset: () => setPhase({ kind: "idle" }),
  };
}

/**
 * Suite de la remise : vérification, choix de l'article, réussite (même effet
 * que « Compte créé ! ») puis action suivante.
 */
export function HandoverSteps({
  handover,
  againLabel,
  onAgain,
  onClose,
}: {
  handover: ReturnType<typeof useHandover>;
  /** « Scanner la commande suivante », « Commande suivante »… */
  againLabel: string;
  onAgain: () => void;
  onClose: () => void;
}) {
  const { phase } = handover;

  if (phase.kind === "idle") return null;

  if (phase.kind === "checking") {
    return (
      <div role="status" className="m-auto flex flex-col items-center gap-3">
        <Loader2 className="size-9 animate-spin text-primary" />
        <p className="text-[15px] text-muted-foreground">Vérification du code…</p>
      </div>
    );
  }

  if (phase.kind === "pick") {
    return (
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <h2 className="text-center text-[22px] font-extrabold">Quel article remets-tu ?</h2>
        <p className="mt-1.5 text-center text-sm leading-5 text-muted-foreground">
          {phase.shopName ? `${phase.shopName} · ` : ""}
          {phase.items.length === 1
            ? "Il reste un article pour ce client."
            : `${phase.items.length} articles attendent ce client. Touche celui que tu donnes maintenant.`}
        </p>
        <ul className="flex-1 space-y-2.5 py-3.5">
          {phase.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => handover.choose(phase, item.id)}
                aria-label={`Remettre ${item.title}`}
                className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card p-2.5 text-left transition-colors hover:border-trust focus-visible:border-trust"
              >
                {mediaCoverUrl(item.images) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaCoverUrl(item.images) ?? undefined} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
                ) : (
                  <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-muted">
                    <Package className="size-5 text-muted-foreground" />
                  </span>
                )}
                <span className="line-clamp-2 min-w-0 flex-1 text-[15px] font-bold">{item.title}</span>
                <ChevronRight className="size-[18px] shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
        <ShipButton label="Fermer" variant="ghost" onClick={onClose} />
      </div>
    );
  }

  if (phase.kind === "done") {
    const { next, remaining } = phase;
    return (
      <>
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-center">
          <SuccessBurst />
          <Reveal delay={300}>
            <h2 className="text-[28px] font-extrabold tracking-tight">Article remis !</h2>
          </Reveal>
          <Reveal delay={REVEAL_AT} className="flex max-w-[360px] flex-col items-center gap-1.5">
            <p className="line-clamp-2 text-[17px] font-extrabold text-primary">{phase.title}</p>
            <p className="text-[15px] leading-[21px] text-muted-foreground">
              {phase.buyerName ?? "Le client"} doit maintenant confirmer la réception dans Kwetu Shop.
            </p>
            {remaining > 0 ? (
              <p className="mt-1.5 text-[15px] font-bold">
                {remaining === 1
                  ? "Il reste 1 article à remettre à ce client."
                  : `Il reste ${remaining} articles à remettre à ce client.`}
              </p>
            ) : null}
          </Reveal>
        </div>
        <Reveal delay={CTA_AT} className="mx-auto mt-6 flex w-full max-w-[440px] flex-col gap-2.5">
          <ShipButton
            label={next ? "Remettre l’article suivant" : againLabel}
            onClick={next ? () => handover.show(next) : onAgain}
          />
          <ShipButton label="Voir la commande" variant="ghost" href={`/orders/${phase.orderId}`} />
          <ShipButton label="Retour aux commandes" variant="ghost" onClick={onClose} />
        </Reveal>
      </>
    );
  }

  const failed = phase.kind === "error";
  return (
    <>
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2.5 text-center">
        {failed ? (
          <CircleX className="size-[76px] text-live" />
        ) : (
          <Info className="size-[76px] text-primary" />
        )}
        <h2 className="text-[22px] font-extrabold">{failed ? "Remise non validée" : phase.title}</h2>
        <p className="max-w-[360px] text-[15px] leading-[21px] text-muted-foreground">
          {failed ? phase.message : phase.text}
        </p>
      </div>
      <div className="mx-auto mt-6 flex w-full max-w-[440px] flex-col gap-2.5">
        <ShipButton label={failed ? "Réessayer" : againLabel} onClick={onAgain} />
        {phase.kind === "notice" && phase.orderId ? (
          <ShipButton label="Voir la commande" variant="ghost" href={`/orders/${phase.orderId}`} />
        ) : null}
        <ShipButton label="Retour aux commandes" variant="ghost" onClick={onClose} />
      </div>
    </>
  );
}
