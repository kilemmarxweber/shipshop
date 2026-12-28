"use client";

import { type CityOption } from "@/components/city-select";
import { type SearchOption } from "@/components/search-select";
import { centsToUsd, usdToCents } from "@/lib/amount-input";
import { fetchJson } from "@/lib/fetch-json";
import { TRANSPORT_MODES, MODE_LABEL, type DeliveryKind, type TransportMode } from "@/lib/transport/rules";
import type { RateInput } from "@/lib/transport/service";
import { cn } from "@/lib/utils";

export type Provider = {
  id: string;
  name: string;
  modes: TransportMode[];
  phone: string | null;
  note: string | null;
  isActive: boolean;
};
export type Rate = RateInput & { id: string };
type RouteCity = { id: string; name: string; countryIso: string; lat: number; lng: number; isActive: boolean };
export type Route = {
  id: string;
  kind: Exclude<DeliveryKind, "LOCAL">;
  isActive: boolean;
  fromCity: RouteCity;
  toCity: RouteCity;
  rates: Rate[];
};
export type ModeDefault = { mode: TransportMode; pricePerKgCents: number | null; currency: string };
/** Société de livraison qui reçoit, dans une ville, les colis venus d'ailleurs. */
export type DestinationPartner = {
  id: string;
  companyId: string;
  name: string;
  companyActive: boolean;
  city: { id: string; name: string };
  address: string;
  commune: string | null;
  quartier: string | null;
  avenue: string | null;
  parcelle: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  isActive: boolean;
  couriers: number;
  members: number;
  /** Zones de livraison ouvertes dans la ville : sans elles, retrait seulement. */
  zones: number;
};
export type Company = { id: string; name: string; phone: string | null; address: string | null };
export type TransportData = {
  providers: Provider[];
  routes: Route[];
  defaults: ModeDefault[];
  partners: DestinationPartner[];
  companies: Company[];
  /** Listes reçues une page à la fois. */
  pageSize: number;
  routesPage: number;
  /** Routes qui répondent à la recherche, et toutes les routes. */
  routesTotal: number;
  routesCount: number;
  partnersPage: number;
  partnersTotal: number;
};

/** Enregistre puis recharge ; renvoie la raison en cas de refus, sinon null. */
export type Save = (method: "POST" | "PATCH", body: object, done: string) => Promise<string | null>;

export async function saveTransport(method: "POST" | "PATCH", body: object) {
  const { res, data } = await fetchJson<{ error?: string }>("/api/admin/transport", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.ok ? null : (data?.error ?? "Échec de l’enregistrement");
}

/** Montant saisi : chiffres, une virgule, deux décimales. */
export function sanitizeAmount(raw: string) {
  const [whole = "", ...rest] = raw.replace(/\./g, ",").replace(/[^\d,]/g, "").split(",");
  return rest.length ? `${whole},${rest.join("").slice(0, 2)}` : whole;
}
export const amountText = (cents: number | null | undefined) => (cents ? centsToUsd(cents).replace(".", ",") : "");
/** Vide : null, c'est-à-dire sur devis. */
export const parseAmount = (text: string) => (text.trim() ? usdToCents(text) : null);

export const cityOptions = (cities: CityOption[], countries: { iso2: string; name: string }[]): SearchOption[] =>
  cities
    .map((city) => ({ id: city.id, label: city.name, hint: countries.find((c) => c.iso2 === city.countryIso)?.name }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));

export const controlClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-surface-2 px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-sm";
export const dialogClass = "max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1">
      <span className="block text-xs font-semibold">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

type ChoiceProps<T extends string> = {
  label: string;
  options: readonly { value: T; label: string }[];
  selected: readonly T[];
  onPick: (value: T) => void;
};

export function Choices<T extends string>({ label, options, selected, onPick }: ChoiceProps<T>) {
  return (
    <div role="group" aria-label={label} className="space-y-1">
      <p className="text-xs font-semibold">{label}</p>
      <div className="flex gap-2">
        {options.map((option) => {
          const on = selected.includes(option.value);
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(option.value)}
              className={cn(
                "h-11 min-w-0 flex-1 truncate rounded-lg border px-2 text-sm font-semibold",
                on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const MODE_OPTIONS = TRANSPORT_MODES.map((value) => ({ value, label: MODE_LABEL[value] }));
