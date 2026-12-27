"use client";

/**
 * ShipDeal 2.0 — éléments d'interface partagés (acheteur et vendeur) :
 * libellés d'étapes, frise de suivi, appel des actions de précommande.
 */
import { fetchJson } from "@/lib/fetch-json";
import type { PinContext } from "@/lib/wallet-pin/prompt";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";

export const PREORDER_STAGE_LABEL: Record<string, string> = {
  SUPPLY_PENDING: "En attente d’approvisionnement",
  SUPPLYING: "Approvisionnement en cours",
  PARTIALLY_RECEIVED: "Partiellement reçu",
  RECEIVED: "Reçu, en contrôle",
  READY: "Prêt",
  DELIVERY_REQUESTED: "Livraison demandée",
  DELIVERY_FEE_PENDING: "Frais de livraison à valider",
  FULFILLMENT_SELECTED: "Remise en cours",
  COMPLETED: "Remis",
  CANCEL_REQUESTED: "Annulation demandée",
  CANCELLED: "Annulée",
  UNAVAILABLE: "Indisponible",
  REFUNDED: "Remboursée",
};

export const WAITING_STAGES = [
  "SUPPLY_PENDING",
  "SUPPLYING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
];

/** Étapes avant la remise : l'acheteur peut encore demander l'annulation. */
export const BEFORE_HANDOVER_STAGES = [
  ...WAITING_STAGES,
  "READY",
  "DELIVERY_REQUESTED",
  "DELIVERY_FEE_PENDING",
];

export const EXIT_STAGES = ["CANCEL_REQUESTED", "CANCELLED", "UNAVAILABLE", "REFUNDED"];

export function preorderStageLabel(stage: string | null | undefined) {
  if (!stage) return "Précommande";
  return PREORDER_STAGE_LABEL[stage] ?? stage;
}

function stageTone(stage: string | null | undefined) {
  switch (stage) {
    case "READY":
    case "COMPLETED":
      return "bg-[#00C853]/15 text-[#00855A]";
    case "RECEIVED":
    case "PARTIALLY_RECEIVED":
    case "FULFILLMENT_SELECTED":
      return "bg-sky-100 text-sky-700";
    case "DELIVERY_REQUESTED":
    case "DELIVERY_FEE_PENDING":
    case "CANCEL_REQUESTED":
      return "bg-[#FF6600]/15 text-[#C24E00]";
    case "CANCELLED":
    case "UNAVAILABLE":
    case "REFUNDED":
      return "bg-zinc-100 text-zinc-600";
    default:
      return "bg-amber-100 text-amber-800";
  }
}

export function PreorderStageBadge({
  stage,
  className,
}: {
  stage: string | null | undefined;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
        stageTone(stage),
        className,
      )}
    >
      {preorderStageLabel(stage)}
    </span>
  );
}

const STEPS = [
  { key: "paid", label: "Payée" },
  { key: "supply", label: "Approvisionnement" },
  { key: "check", label: "Contrôle" },
  { key: "ready", label: "Prêt" },
  { key: "handover", label: "Remis" },
] as const;

function stepIndex(stage: string | null | undefined) {
  switch (stage) {
    case "SUPPLY_PENDING":
    case "SUPPLYING":
    case "PARTIALLY_RECEIVED":
      return 1;
    case "RECEIVED":
      return 2;
    case "READY":
    case "DELIVERY_REQUESTED":
    case "DELIVERY_FEE_PENDING":
      return 3;
    case "FULFILLMENT_SELECTED":
      return 4;
    case "COMPLETED":
      return 5;
    default:
      return 0;
  }
}

/** Frise des étapes vue par l'acheteur (sorties affichées à part). */
export function PreorderStepper({ stage }: { stage: string | null | undefined }) {
  const current = stepIndex(stage);
  return (
    <ol className="flex items-start" aria-label="Suivi de la précommande">
      {STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={step.key} className="flex min-w-0 flex-1 flex-col items-center">
            <div className="flex w-full items-center">
              <span
                className={cn(
                  "h-0.5 flex-1",
                  index === 0 ? "bg-transparent" : done || active ? "bg-[#00C853]" : "bg-zinc-200",
                )}
              />
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold",
                  done
                    ? "border-[#00C853] bg-[#00C853] text-black"
                    : active
                      ? "border-[#00C853] bg-white text-[#00855A]"
                      : "border-zinc-200 bg-white text-zinc-400",
                )}
                aria-current={active ? "step" : undefined}
              >
                {done ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={cn(
                  "h-0.5 flex-1",
                  index === STEPS.length - 1 ? "bg-transparent" : done ? "bg-[#00C853]" : "bg-zinc-200",
                )}
              />
            </div>
            <span
              className={cn(
                "mt-1 px-0.5 text-center text-[10px] leading-tight sm:text-[11px]",
                active ? "font-semibold text-zinc-900" : "text-zinc-500",
              )}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function variantLabel(color?: string | null, size?: string | null) {
  return [color, size].filter((part) => part && part.trim()).join(" · ");
}

export function formatDay(iso: string | null | undefined) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** `yyyy-mm-dd` pour un champ date, depuis une date ISO. */
export function toDateInput(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Fin de journée locale d'un champ date, en ISO (ou null si vide). */
export function fromDateInput(value: string) {
  if (!value) return null;
  const date = new Date(`${value}T18:00:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

/** POST JSON vers une route de précommande ; message d'erreur prêt à afficher. */
export async function postPreorder<T = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
  /** Refus, annulations : l'argent rendu sort du portefeuille du vendeur. */
  pin: PinContext = { title: "Rembourser le client", amounts: [] },
): Promise<ActionResult<T>> {
  try {
    const { res, data } = await fetchJson<T & { error?: string; code?: string }>(url, {
      method: "POST",
      pin,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !data) {
      return {
        ok: false,
        error:
          data?.error ??
          (res.status === 503 ? "Connexion impossible, réessayez" : "Action impossible"),
        code: data?.code,
      };
    }
    return { ok: true, data };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Action impossible",
    };
  }
}
