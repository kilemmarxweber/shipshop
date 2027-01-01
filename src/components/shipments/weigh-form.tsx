"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Field, amountText, controlClass, parseAmount, sanitizeAmount } from "@/components/admin-transport/shared";
import { ShipButton } from "@/components/ship-button";
import { MODE_ICON } from "@/components/shipments/parts";
import { askConfirm } from "@/lib/confirm";
import { formatEstimate, formatWeight, kgText, parseKg, sanitizeCm, sanitizeKg } from "@/lib/product-measures";
import type { ShipmentDetail } from "@/lib/shipments/client";
import type { TripOption } from "@/lib/shipments/estimate";
import { billableGrams, cargoCost, delayText, MODE_LABEL, totalGrams, type Parcel } from "@/lib/transport/rules";
import { cn, formatMoney } from "@/lib/utils";

type ParcelText = { key: number; kg: string; lengthCm: string; widthCm: string; heightCm: string };
const SIDES = [
  ["lengthCm", "Longueur"],
  ["widthCm", "Largeur"],
  ["heightCm", "Hauteur"],
] as const;

const emptyParcel = (key: number): ParcelText => ({ key, kg: "", lengthCm: "", widthCm: "", heightCm: "" });
const parcelText = (parcel: Parcel, key: number): ParcelText => ({
  key,
  kg: kgText(parcel.weightGrams),
  lengthCm: String(parcel.lengthCm ?? ""),
  widthCm: String(parcel.widthCm ?? ""),
  heightCm: String(parcel.heightCm ?? ""),
});
const toParcel = (text: ParcelText): Parcel => ({
  weightGrams: parseKg(text.kg) ?? 0,
  lengthCm: Number(text.lengthCm) || null,
  widthCm: Number(text.widthCm) || null,
  heightCm: Number(text.heightCm) || null,
});

/**
 * Pesée et prix du transport. Le total affiché est recalculé par le serveur à
 * partir du tarif enregistré ; le client doit ensuite l'accepter.
 */
export function WeighForm({
  shipment,
  busy,
  onSubmit,
}: {
  shipment: ShipmentDetail;
  busy: boolean;
  onSubmit: (body: object) => void;
}) {
  const { options, quote, preferredMode, paidCents } = shipment;
  const [rateId, setRateId] = useState(
    () => (options.find((option) => option.mode === (quote?.mode ?? preferredMode)) ?? options[0])?.rateId ?? "",
  );
  const [parcels, setParcels] = useState<ParcelText[]>(() =>
    quote ? quote.parcels.map(parcelText) : [emptyParcel(0)],
  );
  const [amount, setAmount] = useState("");
  const [customs, setCustoms] = useState(() =>
    quote && shipment.kind === "INTERNATIONAL" ? amountText(quote.customsCents) || "0" : "",
  );
  const [fees, setFees] = useState(() => (quote?.feesCents ? amountText(quote.feesCents) : ""));
  const [feesLabel, setFeesLabel] = useState(() => quote?.feesLabel ?? "");
  const [note, setNote] = useState("");
  const option = options.find((o) => o.rateId === rateId) ?? options[0];
  const abroad = shipment.kind === "INTERNATIONAL";

  if (!option) {
    return (
      <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        Aucun tarif n’est actif de {shipment.from} à {shipment.to}. Demande à l’équipe Kuetu Shop d’en ajouter un.
      </p>
    );
  }

  const byVolume = option.volumetricDivisor != null;
  const values = parcels.map(toParcel);
  const weighed = values.every((p) => p.weightGrams > 0);
  const measured = !byVolume || values.every((p) => p.lengthCm && p.widthCm && p.heightCm);
  const manualCents = option.pricePerKgCents == null ? parseAmount(amount) : null;
  const cargo = option.pricePerKgCents == null ? manualCents : (cargoCost(values, option)?.amountCents ?? null);
  // Douane fixée par l'équipe sur ce tarif, sinon indiquée ici (0 s'il n'y en a pas).
  const customsCents = abroad ? (option.customsCents ?? parseAmount(customs)) : 0;
  const feesCents = abroad ? (parseAmount(fees) ?? 0) : 0;
  const feesNamed = feesCents === 0 || feesLabel.trim().length > 0;
  const total = cargo != null && customsCents != null ? cargo + customsCents + feesCents : null;
  const ready = weighed && measured && Boolean(cargo) && customsCents != null && feesNamed;
  const billed = billableGrams(values, option.volumetricDivisor);
  const due = (total ?? 0) - paidCents;
  const estimate = formatEstimate(shipment.estimatedWeight);

  const edit = (key: number, change: Partial<ParcelText>) =>
    setParcels((list) => list.map((parcel) => (parcel.key === key ? { ...parcel, ...change } : parcel)));

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy) return;
        onSubmit({
          action: "quote",
          rateId: option.rateId,
          parcels: byVolume ? values : values.map(({ weightGrams }) => ({ weightGrams })),
          manualCents,
          ...(abroad
            ? {
                customsCents: option.customsCents == null ? customsCents : null,
                feesCents,
                feesLabel: feesCents > 0 ? feesLabel.trim() : null,
              }
            : {}),
          note,
        });
      }}
    >
      <div role="radiogroup" aria-label="Moyen de transport" className="space-y-2">
        <p className="text-xs font-semibold">Transport</p>
        {options.map((o) => (
          <RateOption
            key={o.rateId}
            option={o}
            wanted={o.mode === preferredMode}
            selected={o.rateId === option.rateId}
            onPick={() => setRateId(o.rateId)}
          />
        ))}
      </div>

      <fieldset className="min-w-0 space-y-3">
        <legend className="text-xs font-semibold">Colis emballé et pesé</legend>
        {estimate ? (
          <p className="text-xs text-muted-foreground">Estimation d’après les fiches : {estimate}. Pèse le vrai colis.</p>
        ) : null}
        {parcels.map((parcel, index) => (
          <div key={parcel.key} className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={parcels.length > 1 ? `Colis ${index + 1} : poids (kg)` : "Poids (kg)"}>
                  <input
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="Ex. 12,5"
                    value={parcel.kg}
                    onChange={(event) => edit(parcel.key, { kg: sanitizeKg(event.target.value) })}
                    className={controlClass}
                  />
                </Field>
              </div>
              {parcels.length > 1 ? (
                <button
                  type="button"
                  aria-label={`Retirer le colis ${index + 1}`}
                  onClick={() =>
                    void askConfirm({ title: `Retirer le colis ${index + 1} ?`, confirmLabel: "Retirer" }).then((sure) => {
                      if (sure) setParcels((list) => list.filter((p) => p.key !== parcel.key));
                    })
                  }
                  className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground"
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              ) : null}
            </div>
            {byVolume ? (
              <div className="grid grid-cols-3 gap-2">
                {SIDES.map(([side, label]) => (
                  <Field key={side} label={`${label} (cm)`}>
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      value={parcel[side]}
                      onChange={(event) => edit(parcel.key, { [side]: sanitizeCm(event.target.value) })}
                      className={controlClass}
                    />
                  </Field>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {parcels.length < 20 ? (
          <button
            type="button"
            onClick={() => setParcels((list) => [...list, emptyParcel(Math.max(...list.map((p) => p.key)) + 1)])}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-sm font-semibold text-primary"
          >
            <Plus aria-hidden className="size-4" />
            Ajouter un colis
          </button>
        ) : null}
      </fieldset>

      {option.pricePerKgCents == null ? (
        <Field
          label={`Montant demandé par le transporteur (${option.currency})`}
          hint={option.minCents > 0 ? `Minimum : ${formatMoney(option.minCents, option.currency)}` : undefined}
        >
          <input
            inputMode="decimal"
            autoComplete="off"
            placeholder="Ex. 25"
            value={amount}
            onChange={(event) => setAmount(sanitizeAmount(event.target.value))}
            className={controlClass}
          />
        </Field>
      ) : null}

      {abroad ? (
        <fieldset className="min-w-0 space-y-3">
          <legend className="text-xs font-semibold">Envoi vers un autre pays</legend>
          {option.customsCents != null ? (
            <p className="text-sm">
              Douane et formalités : <strong>{formatMoney(option.customsCents, option.currency)}</strong>, fixées par
              Kuetu Shop pour ce tarif.
            </p>
          ) : (
            <Field label={`Douane et formalités (${option.currency})`} hint="0 s’il n’y en a pas">
              <input
                inputMode="decimal"
                autoComplete="off"
                placeholder="Ex. 15"
                value={customs}
                onChange={(event) => setCustoms(sanitizeAmount(event.target.value))}
                className={controlClass}
              />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Autres frais (${option.currency}, facultatif)`}>
              <input
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={fees}
                onChange={(event) => setFees(sanitizeAmount(event.target.value))}
                className={controlClass}
              />
            </Field>
            <Field label="Nom de ces frais">
              <input
                maxLength={80}
                placeholder="Ex. emballage renforcé"
                value={feesLabel}
                onChange={(event) => setFeesLabel(event.target.value)}
                className={controlClass}
              />
            </Field>
          </div>
        </fieldset>
      ) : null}

      <Field label="Message au client (facultatif)">
        <input
          value={note}
          maxLength={300}
          onChange={(event) => setNote(event.target.value)}
          className={controlClass}
        />
      </Field>

      <div className="rounded-xl bg-muted/50 p-3 text-sm" aria-live="polite">
        {ready ? (
          <>
            {abroad ? (
              <>
                <p className="flex justify-between gap-3">
                  <span>Transport</span>
                  <span>{formatMoney(cargo!, option.currency)}</span>
                </p>
                <p className="flex justify-between gap-3">
                  <span>Douane et formalités</span>
                  <span>{formatMoney(customsCents!, option.currency)}</span>
                </p>
                {feesCents > 0 ? (
                  <p className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">{feesLabel.trim()}</span>
                    <span>{formatMoney(feesCents, option.currency)}</span>
                  </p>
                ) : null}
              </>
            ) : null}
            <p className="flex justify-between gap-3 font-bold">
              <span>{abroad ? "Total" : "Prix du transport"}</span>
              <span>{formatMoney(total!, option.currency)}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {formatWeight(totalGrams(values))}
              {billed > totalGrams(values) ? ` · ${formatWeight(billed)} facturés (volume)` : ""}
              {option.pricePerKgCents != null && cargo === option.minCents ? " · minimum du transporteur" : ""}
            </p>
            {paidCents > 0 ? (
              <p className="mt-1 text-xs">
                {due > 0
                  ? `Déjà payé : ${formatMoney(paidCents, option.currency)}. Le client paiera ${formatMoney(due, option.currency)} en plus.`
                  : `Le client a déjà payé ${formatMoney(paidCents, option.currency)} : rien à demander de plus.`}
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {!weighed
              ? "Indique le poids pour voir le prix."
              : !measured
                ? "Ce transporteur tient compte du volume : indique les trois dimensions."
                : !cargo
                  ? "Indique le montant demandé par le transporteur."
                  : customsCents == null
                    ? "Indique la douane et les formalités (0 s’il n’y en a pas)."
                    : "Donne un nom aux autres frais : le client doit savoir ce qu’il paie."}
          </p>
        )}
      </div>

      <ShipButton
        type="submit"
        label={paidCents > 0 ? "Demander le complément" : "Envoyer le prix au client"}
        busy={busy}
        disabled={!ready || due <= 0}
      />
    </form>
  );
}

function RateOption({
  option,
  wanted,
  selected,
  onPick,
}: {
  option: TripOption;
  wanted: boolean;
  selected: boolean;
  onPick: () => void;
}) {
  const Icon = MODE_ICON[option.mode];
  const delay = delayText(option.minDays, option.maxDays);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onPick}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left",
        selected ? "border-primary bg-primary/10" : "border-border",
      )}
    >
      <Icon aria-hidden className={cn("size-5 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 text-sm font-bold">
        {[MODE_LABEL[option.mode], option.provider].filter(Boolean).join(" · ")}
        {wanted ? <span className="block text-xs font-normal text-primary">Choisi par le client</span> : null}
      </span>
      <span className="shrink-0 text-right text-xs text-muted-foreground">
        <span className="block font-semibold text-foreground">
          {option.pricePerKgCents == null
            ? "Sur devis"
            : `${formatMoney(option.pricePerKgCents, option.currency)} / kg`}
        </span>
        {delay}
      </span>
    </button>
  );
}
