"use client";

import { useState } from "react";
import { useCities } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { APP_CURRENCIES } from "@/lib/money";
import { MODE_LABEL, TRANSPORT_MODES, type TransportMode } from "@/lib/transport/rules";
import {
  amountText,
  Choices,
  cityOptions,
  controlClass,
  dialogClass,
  Field,
  MODE_OPTIONS,
  parseAmount,
  sanitizeAmount,
  type ModeDefault,
  type Provider,
  type Rate,
  type Route,
  type Save,
} from "./shared";

export type DialogProps = { onClose: () => void; save: Save };

export function Shell({
  title,
  description,
  busy,
  error,
  action,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  description: string;
  busy: boolean;
  error: string | null;
  action: string;
  onClose: () => void;
  onSubmit: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={dialogClass}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="min-w-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {children}
          {error ? (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="h-11 w-full" disabled={busy}>
            {busy ? "Enregistrement…" : action}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Enregistre, et ferme la fenêtre seulement si c'est accepté. */
export function useSubmit({ onClose, save }: DialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(...args: Parameters<Save>) {
    setBusy(true);
    setError(null);
    const refused = await save(...args);
    setBusy(false);
    if (refused) setError(refused);
    else onClose();
  }
  return { busy, error, submit };
}

const digits = (raw: string) => raw.replace(/\D/g, "");
const number = (text: string) => (text ? Number(text) : null);

export function RateDialog({
  route,
  rate,
  providers,
  defaults,
  ...dialog
}: DialogProps & { route: Route; rate: Rate | null; providers: Provider[]; defaults: ModeDefault[] }) {
  const { busy, error, submit } = useSubmit(dialog);
  const general = (mode: TransportMode) => defaults.find((d) => d.mode === mode);
  const suggested = (mode: TransportMode) =>
    route.kind === "INTERNATIONAL" ? "" : amountText(general(mode)?.pricePerKgCents);
  const [form, setForm] = useState(() => {
    const mode = rate?.mode ?? TRANSPORT_MODES.find((m) => !route.rates.some((r) => r.mode === m)) ?? "BUS";
    return {
      mode,
      providerId: rate?.providerId ?? "",
      price: rate ? amountText(rate.pricePerKgCents) : suggested(mode),
      currency: rate?.currency ?? general(mode)?.currency ?? "USD",
      min: amountText(rate?.minCents),
      minDays: rate?.minDays?.toString() ?? "",
      maxDays: rate?.maxDays?.toString() ?? "",
      validFrom: rate?.validFrom ?? "",
      validTo: rate?.validTo ?? "",
      divisor: rate?.volumetricDivisor?.toString() ?? "",
    };
  });
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));
  const usable = providers.filter((p) => p.modes.includes(form.mode) && (p.isActive || p.id === rate?.providerId));

  function pickMode(mode: TransportMode) {
    const keeps = providers.some((p) => p.id === form.providerId && p.modes.includes(mode));
    set({
      mode,
      providerId: keeps ? form.providerId : "",
      // Nouveau moyen : le prix et la devise proposés suivent le moyen choisi.
      ...(rate ? {} : { price: suggested(mode), currency: general(mode)?.currency ?? "USD" }),
    });
  }

  function onSubmit() {
    const values = {
      mode: form.mode,
      providerId: form.providerId || null,
      pricePerKgCents: parseAmount(form.price),
      currency: form.currency,
      minCents: parseAmount(form.min) ?? 0,
      minDays: number(form.minDays),
      maxDays: number(form.maxDays),
      validFrom: form.validFrom || null,
      validTo: form.validTo || null,
      volumetricDivisor: number(form.divisor),
    };
    void (rate
      ? submit("PATCH", { type: "rate", id: rate.id, rate: values }, "Tarif modifié")
      : submit("POST", { type: "rate", routeId: route.id, rate: values }, "Moyen de transport ajouté"));
  }

  return (
    <Shell
      title={rate ? "Modifier le tarif" : "Ajouter un moyen de transport"}
      description={`${route.fromCity.name} → ${route.toCity.name}`}
      busy={busy}
      error={error}
      action="Enregistrer"
      onClose={dialog.onClose}
      onSubmit={onSubmit}
    >
      <Choices label="Moyen" options={MODE_OPTIONS} selected={[form.mode]} onPick={pickMode} />
      <Field label="Transporteur (facultatif)">
        <select className={controlClass} value={form.providerId} onChange={(e) => set({ providerId: e.target.value })}>
          <option value="">Non précisé</option>
          {usable.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Prix au kilo" hint="Vide : sur devis">
          <input
            className={controlClass}
            inputMode="decimal"
            placeholder="Sur devis"
            value={form.price}
            onChange={(e) => set({ price: sanitizeAmount(e.target.value) })}
          />
        </Field>
        <Field label="Devise">
          <select className={controlClass} value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
            {APP_CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Minimum facturé" hint="Même pour un petit colis">
          <input
            className={controlClass}
            inputMode="decimal"
            placeholder="Aucun"
            value={form.min}
            onChange={(e) => set({ min: sanitizeAmount(e.target.value) })}
          />
        </Field>
        <Field label="Diviseur volumétrique" hint="Vide : poids réel seul. Avion : souvent 6000">
          <input
            className={controlClass}
            inputMode="numeric"
            placeholder="Aucun"
            maxLength={5}
            value={form.divisor}
            onChange={(e) => set({ divisor: digits(e.target.value) })}
          />
        </Field>
        <Field label="Délai minimum (jours)">
          <input
            className={controlClass}
            inputMode="numeric"
            maxLength={3}
            value={form.minDays}
            onChange={(e) => set({ minDays: digits(e.target.value) })}
          />
        </Field>
        <Field label="Délai maximum (jours)">
          <input
            className={controlClass}
            inputMode="numeric"
            maxLength={3}
            value={form.maxDays}
            onChange={(e) => set({ maxDays: digits(e.target.value) })}
          />
        </Field>
        <Field label="Valable du">
          <input
            type="date"
            className={controlClass}
            value={form.validFrom}
            onChange={(e) => set({ validFrom: e.target.value })}
          />
        </Field>
        <Field label="Jusqu’au (inclus)">
          <input
            type="date"
            className={controlClass}
            value={form.validTo}
            onChange={(e) => set({ validTo: e.target.value })}
          />
        </Field>
      </div>
    </Shell>
  );
}

export function RouteDialog({ defaults, ...dialog }: DialogProps & { defaults: ModeDefault[] }) {
  const { busy, error, submit } = useSubmit(dialog);
  const { cities, countries } = useCities();
  const [ends, setEnds] = useState<{ from: string | null; to: string | null }>({ from: null, to: null });
  const [kind, setKind] = useState<"REGIONAL" | "INTERCITY">("INTERCITY");
  const [bothWays, setBothWays] = useState(true);
  const [modes, setModes] = useState<TransportMode[]>([]);
  const [prices, setPrices] = useState<Partial<Record<TransportMode, string>>>({});
  const [missing, setMissing] = useState(false);
  const options = cityOptions(cities, countries);
  const country = (id: string | null) => cities.find((c) => c.id === id)?.countryIso;
  const international = Boolean(ends.from && ends.to && country(ends.from) !== country(ends.to));
  const general = (mode: TransportMode) => defaults.find((d) => d.mode === mode);
  // Entre deux pays, pas de tarif général : sur devis tant que l'équipe ne fixe pas un prix.
  const price = (mode: TransportMode) =>
    prices[mode] ?? (international ? "" : amountText(general(mode)?.pricePerKgCents));

  function onSubmit() {
    if (!ends.from || !ends.to) {
      setMissing(true);
      return;
    }
    void submit(
      "POST",
      {
        type: "route",
        fromCityId: ends.from,
        toCityId: ends.to,
        kind,
        bothWays,
        rates: modes.map((mode) => ({
          mode,
          pricePerKgCents: parseAmount(price(mode)),
          currency: general(mode)?.currency ?? "USD",
        })),
      },
      "Route ajoutée",
    );
  }

  return (
    <Shell
      title="Nouvelle route"
      description="Le transporteur, les délais et le minimum se règlent ensuite sur chaque moyen."
      busy={busy}
      error={error}
      action="Créer la route"
      onClose={dialog.onClose}
      onSubmit={onSubmit}
    >
      {(["from", "to"] as const).map((end) => (
        <div key={end} className="space-y-1">
          <label htmlFor={`route-${end}`} className="text-xs font-semibold">
            {end === "from" ? "Ville de départ" : "Ville d’arrivée"}
          </label>
          <SearchSelect
            id={`route-${end}`}
            options={options.filter((o) => o.id !== (end === "from" ? ends.to : ends.from))}
            value={ends[end]}
            onChange={(id) => setEnds((now) => ({ ...now, [end]: id }))}
            placeholder="Chercher une ville"
            empty="Ville absente : ajoutez-la dans l’onglet « Villes »."
            invalid={missing && !ends[end]}
          />
        </div>
      ))}
      {missing && (!ends.from || !ends.to) ? (
        <p role="alert" className="text-xs text-destructive">
          Choisissez les deux villes.
        </p>
      ) : null}
      {international ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <strong>Internationale</strong> : les deux villes sont dans des pays différents.
        </p>
      ) : (
        <Choices
          label="Type de route"
          options={[
            { value: "INTERCITY", label: "Interurbaine" },
            { value: "REGIONAL", label: "Régionale" },
          ]}
          selected={[kind]}
          onPick={setKind}
        />
      )}
      <Choices
        label="Moyens disponibles"
        options={MODE_OPTIONS}
        selected={modes}
        onPick={(mode) => setModes((now) => (now.includes(mode) ? now.filter((m) => m !== mode) : [...now, mode]))}
      />
      {modes.length > 0 ? (
        <div className="grid grid-cols-2 gap-3">
          {TRANSPORT_MODES.filter((mode) => modes.includes(mode)).map((mode) => (
            <Field
              key={mode}
              label={`${MODE_LABEL[mode]}, par kilo (${general(mode)?.currency ?? "USD"})`}
              hint="Vide : sur devis"
            >
              <input
                className={controlClass}
                inputMode="decimal"
                placeholder="Sur devis"
                value={price(mode)}
                onChange={(e) => setPrices((now) => ({ ...now, [mode]: sanitizeAmount(e.target.value) }))}
              />
            </Field>
          ))}
        </div>
      ) : null}
      <label className="flex min-h-11 items-center gap-2.5 text-sm">
        <input
          type="checkbox"
          className="size-5 accent-primary"
          checked={bothWays}
          onChange={(e) => setBothWays(e.target.checked)}
        />
        Créer aussi la route du retour, aux mêmes prix
      </label>
    </Shell>
  );
}

export function ProviderDialog({ provider, ...dialog }: DialogProps & { provider: Provider | null }) {
  const { busy, error, submit } = useSubmit(dialog);
  const [form, setForm] = useState({
    name: provider?.name ?? "",
    modes: provider?.modes ?? [],
    phone: provider?.phone ?? "",
    note: provider?.note ?? "",
  });
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));

  function onSubmit() {
    const values = { ...form, phone: form.phone.trim() || null, note: form.note.trim() || null };
    void (provider
      ? submit("PATCH", { type: "provider", id: provider.id, ...values }, "Transporteur modifié")
      : submit("POST", { type: "provider", ...values }, "Transporteur ajouté"));
  }

  return (
    <Shell
      title={provider ? "Modifier le transporteur" : "Nouveau transporteur"}
      description="Compagnie de bus, agence de fret ou compagnie aérienne qui porte les colis."
      busy={busy}
      error={error}
      action="Enregistrer"
      onClose={dialog.onClose}
      onSubmit={onSubmit}
    >
      <Field label="Nom">
        <input
          className={controlClass}
          maxLength={80}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Choices
        label="Moyens proposés"
        options={MODE_OPTIONS}
        selected={form.modes}
        onPick={(mode) =>
          set({ modes: form.modes.includes(mode) ? form.modes.filter((m) => m !== mode) : [...form.modes, mode] })
        }
      />
      <Field label="Téléphone (facultatif)">
        <input
          type="tel"
          className={controlClass}
          maxLength={30}
          value={form.phone}
          onChange={(e) => set({ phone: e.target.value })}
        />
      </Field>
      <Field label="Note interne (facultatif)">
        <input
          className={controlClass}
          maxLength={300}
          value={form.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </Field>
    </Shell>
  );
}
