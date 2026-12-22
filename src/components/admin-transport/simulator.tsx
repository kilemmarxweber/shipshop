"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useCities } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import { formatWeight, parseKg, sanitizeCm, sanitizeKg } from "@/lib/product-measures";
import { delayText, KIND_LABEL, MODE_LABEL } from "@/lib/transport/rules";
import type { TransportEstimate } from "@/lib/transport/service";
import { formatMoney } from "@/lib/utils";
import { cityOptions, controlClass, Field } from "./shared";

const SIDES = [
  ["lengthCm", "Longueur (cm)"],
  ["widthCm", "Largeur (cm)"],
  ["heightCm", "Hauteur (cm)"],
] as const;

/** Vérifie ce que donne un envoi avec les tarifs enregistrés. Ne crée rien. */
export function TransportSimulator() {
  const { cities, countries } = useCities();
  const [form, setForm] = useState<Record<string, string>>({});
  const [estimate, setEstimate] = useState<TransportEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const options = cityOptions(cities, countries);
  const set = (key: string, value: string) => {
    setForm((now) => ({ ...now, [key]: value }));
    // Le résultat affiché ne correspondrait plus à la saisie.
    setEstimate(null);
  };

  async function check() {
    const params = new URLSearchParams({ from: form.from ?? "", to: form.to ?? "" });
    const grams = parseKg(form.kg ?? "");
    if (grams) params.set("grams", String(grams));
    for (const [key] of SIDES) if (form[key]) params.set(key, form[key]);
    setBusy(true);
    const { res, data } = await fetchJson<{ estimate?: TransportEstimate; error?: string }>(
      `/api/admin/transport/estimate?${params}`,
    );
    setBusy(false);
    if (res.ok && data?.estimate) setEstimate(data.estimate);
    else toast.error(data?.error ?? "Calcul impossible");
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {(["from", "to"] as const).map((end) => (
          <div key={end} className="min-w-0 space-y-1">
            <label htmlFor={`sim-${end}`} className="text-xs font-semibold">
              {end === "from" ? "Départ" : "Arrivée"}
            </label>
            <SearchSelect
              id={`sim-${end}`}
              options={options}
              value={form[end] ?? null}
              onChange={(id) => set(end, id)}
              placeholder="Chercher une ville"
              empty="Aucune ville de ce nom."
              disabled={busy}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Poids (kg)">
          <input
            className={controlClass}
            inputMode="decimal"
            disabled={busy}
            value={form.kg ?? ""}
            onChange={(e) => set("kg", sanitizeKg(e.target.value))}
          />
        </Field>
        {SIDES.map(([key, label]) => (
          <Field key={key} label={label}>
            <input
              className={controlClass}
              inputMode="numeric"
              disabled={busy}
              value={form[key] ?? ""}
              onChange={(e) => set(key, sanitizeCm(e.target.value))}
            />
          </Field>
        ))}
      </div>
      <Button type="submit" variant="outline" className="h-11 w-full" disabled={busy || !form.from || !form.to}>
        {busy ? "Calcul…" : "Calculer"}
      </Button>
      {estimate ? <Result estimate={estimate} /> : null}
    </form>
  );
}

function Result({ estimate }: { estimate: TransportEstimate }) {
  const { kind, from, to, distanceKm, covered, finalDelivery, options } = estimate;
  return (
    <div aria-live="polite" className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">
        Livraison {KIND_LABEL[kind].toLowerCase()}
        {kind === "LOCAL"
          ? ` à ${to.name}`
          : ` : ${from.name} → ${to.name}, ${distanceKm.toLocaleString("fr")} km à vol d’oiseau`}
      </p>
      {options.length > 0 ? (
        <ul className="divide-y divide-border">
          {options.map((option, index) => (
            <li key={option.rateId} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {[MODE_LABEL[option.mode], option.provider].filter(Boolean).join(" · ")}
                  {index === 0 ? <span className="ml-2 text-[11px] font-semibold text-primary">Conseillé</span> : null}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {[
                    option.pricePerKgCents == null
                      ? null
                      : `${formatMoney(option.pricePerKgCents, option.currency)}/kg`,
                    option.billableGrams ? `${formatWeight(option.billableGrams)} facturés` : null,
                    delayText(option.minDays, option.maxDays),
                    kind === "INTERNATIONAL"
                      ? option.customsCents == null
                        ? "douane indiquée par la boutique"
                        : `+ douane ${formatMoney(option.customsCents, option.currency)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <p className="shrink-0 text-sm font-semibold tabular-nums">
                {option.amountCents != null
                  ? formatMoney(option.amountCents, option.currency)
                  : option.pricePerKgCents == null
                    ? "Sur devis"
                    : "Poids à saisir"}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {kind === "LOCAL"
          ? covered
            ? "Le prix vient des zones de livraison de la ville."
            : "Aucune zone de livraison ouverte dans cette ville."
          : !covered
            ? "Route non couverte : aucun tarif ne s’applique tant qu’un moyen n’est pas ajouté."
            : finalDelivery
              ? "À l’arrivée, la ville a des zones : la livraison à domicile s’ajoute au transport."
              : "À l’arrivée, aucune zone de livraison : le client devra retirer son colis."}
      </p>
    </div>
  );
}
