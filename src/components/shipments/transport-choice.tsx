"use client";

import { Truck } from "lucide-react";
import { MODE_ICON } from "@/components/shipments/parts";
import { formatEstimate } from "@/lib/product-measures";
import {
  arrivalText,
  customsText,
  isAbroad,
  tripModes,
  tripOption,
  tripPlace,
  tripPrice,
  type Trip,
} from "@/lib/shipments/estimate";
import { delayText, MODE_LABEL, type TransportMode } from "@/lib/transport/rules";
import { cn } from "@/lib/utils";

/**
 * Boutique dans une autre ville : choix du moyen de transport. Le prix affiché
 * est une estimation ; rien n'est débité pour le transport à la commande.
 */
export function TransportChoice({
  trips,
  mode,
  onMode,
}: {
  /** Un trajet par boutique concernée. */
  trips: Trip[];
  mode: TransportMode | null;
  onMode: (mode: TransportMode) => void;
}) {
  const only = trips.length === 1 ? trips[0]! : null;
  const to = tripPlace(trips[0]!, "to");
  const weight = only ? formatEstimate(only.estimatedWeight) : null;
  const abroad = isAbroad(trips);
  return (
    <div className="min-w-0 space-y-3 rounded-xl border border-primary/35 bg-primary/10 p-3">
      <p className="flex items-center gap-2 text-sm font-bold">
        <Truck aria-hidden className="size-4 shrink-0 text-primary" />
        {only ? `Envoi de ${tripPlace(only, "from")} à ${to}` : `Envois vers ${to}`}
      </p>
      <div role="radiogroup" aria-label="Moyen de transport" className="grid gap-2 sm:grid-cols-3">
        {tripModes(trips).map((value) => {
          const Icon = MODE_ICON[value];
          const option = only?.options.find((o) => o.mode === value);
          const delay = option ? delayText(option.minDays, option.maxDays) : null;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => onMode(value)}
              className={cn(
                "flex min-h-12 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border bg-card px-3 py-2 text-left sm:flex-col sm:items-start sm:gap-1",
                mode === value ? "border-primary ring-1 ring-primary" : "border-border",
              )}
            >
              <Icon aria-hidden className={cn("size-5 shrink-0", mode === value ? "text-primary" : "text-muted-foreground")} />
              <span className="min-w-0 flex-1 text-sm font-bold">{MODE_LABEL[value]}</span>
              {option ? (
                <span className="text-right text-xs text-muted-foreground sm:text-left">
                  <span className="block font-semibold text-foreground">
                    {tripPrice(option, only!.estimatedWeight)}
                  </span>
                  {only!.kind === "INTERNATIONAL" ? <span className="block">{customsText(option)}</span> : null}
                  {delay}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {only ? null : (
        <ul className="space-y-1 text-xs">
          {trips.map((trip, index) => {
            const option = tripOption(trip, mode)!;
            const delay = delayText(option.minDays, option.maxDays);
            return (
              <li key={index}>
                Depuis {tripPlace(trip, "from")} : {MODE_LABEL[option.mode]} · {tripPrice(option, trip.estimatedWeight)}
                {trip.kind === "INTERNATIONAL" ? ` · ${customsText(option)}` : ""}
                {delay ? ` · ${delay}` : ""}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs leading-relaxed">
        {abroad
          ? "Envoi vers un autre pays. Tu paies maintenant les articles seulement. La boutique pèse le colis et t’envoie le prix exact : transport, douane et formalités, et autres frais éventuels, chacun sur sa ligne. Rien n’est débité sans ton accord."
          : "Tu paies maintenant les articles seulement. La boutique pèse le colis et t’envoie le prix exact du transport : rien n’est débité sans ton accord."}
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {weight ? `Poids estimé : ${weight}. ` : ""}
        {arrivalText(trips, to)}
      </p>
    </div>
  );
}
