"use client";

import { AddCity, CityGroup, FormSection } from "@/components/shop-users/form-parts";
import { Muted } from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/money";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

type Grid = {
  rates: { cityId: string; baseCents: number; ratePerKmCents: number }[];
  cities: { id: string; name: string }[];
};
type Row = { base: string; km: string };
type Draft = Record<string, Row>;

const EMPTY: Row = { base: "", km: "" };
const EXAMPLE_KM = 5;
/** Plafonds du serveur, en dollars. */
const MAX_BASE = 10_000;
const MAX_KM = 1_000;

/** Vide : 0. Illisible, négatif ou trop grand : null. */
function cents(text: string, max: number) {
  const value = Number(text.trim().replace(",", "."));
  return Number.isFinite(value) && value >= 0 && value <= max ? Math.round(value * 100) : null;
}

async function call(url: string, init?: RequestInit): Promise<Grid> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? "Tarifs indisponibles");
  return data as Grid;
}

const text = (value: number) => String(value / 100).replace(".", ",");
const draftOf = (grid: Grid): Draft =>
  Object.fromEntries(grid.rates.map((r) => [r.cityId, { base: text(r.baseCents), km: text(r.ratePerKmCents) }]));

/** Grille de la société de livraison : un tarif à la distance par ville. */
export function PartnerRates({ partnerId, homeCityId }: { partnerId: string; homeCityId?: string | null }) {
  const [grid, setGrid] = useState<Grid | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, act } = usePeopleAction();
  const url = `/api/partners/${encodeURIComponent(partnerId)}/rates`;

  const show = useCallback((next: Grid) => {
    setGrid(next);
    setDraft(draftOf(next));
    setProblem(null);
  }, []);

  useEffect(() => {
    call(url).then(show, () => setFailed(true));
  }, [url, show]);

  if (!grid) return <Muted>{failed ? "Tarifs indisponibles." : "Chargement…"}</Muted>;

  const nameOf = (cityId: string) => grid.cities.find((city) => city.id === cityId)?.name;
  const priced = Object.keys(draft);
  // Rien encore : la ville de la société est proposée d'office.
  const home = homeCityId && nameOf(homeCityId) ? homeCityId : null;
  const shown = priced.length === 0 && home ? [home] : priced;
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(grid));

  const edit = (next: (all: Draft) => Draft) => {
    setProblem(null);
    setDraft(next);
  };

  const save = () => {
    const rates = Object.entries(draft).map(([cityId, row]) => ({
      cityId,
      baseCents: cents(row.base, MAX_BASE),
      ratePerKmCents: cents(row.km, MAX_KM),
    }));
    const wrong = rates.find((row) => row.baseCents === null || row.ratePerKmCents === null);
    if (wrong) {
      setProblem(`${nameOf(wrong.cityId) ?? "Tarif"} : indiquez un montant en dollars, par exemple 2,50.`);
      return;
    }
    void act(async () => {
      show(
        await call(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rates }),
        }),
      );
      return "Tarifs enregistrés";
    });
  };

  return (
    <FormSection
      title="Tarifs par ville"
      hint="Prix d’une course : prise en charge + prix par km entre la boutique et le client. Dans une ville sans tarif, celui de la zone s’applique."
    >
      {shown.map((cityId) => {
        const row = draft[cityId] ?? EMPTY;
        const set = (key: keyof Row) => (value: string) =>
          edit((all) => ({ ...all, [cityId]: { ...(all[cityId] ?? EMPTY), [key]: value } }));
        const base = cents(row.base, MAX_BASE);
        const km = cents(row.km, MAX_KM);
        return (
          <CityGroup
            key={cityId}
            cityId={cityId}
            name={nameOf(cityId)}
            onRemove={
              draft[cityId]
                ? () => edit((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== cityId)))
                : undefined
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <Amount label="Prise en charge" value={row.base} wrong={base === null} onChange={set("base")} />
              <Amount label="Prix par km" value={row.km} wrong={km === null} onChange={set("km")} />
            </div>
            {base !== null && km !== null && base + km > 0 ? (
              <p className="text-xs leading-[17px] text-muted-foreground">
                Course de {EXAMPLE_KM} km :{" "}
                <span className="font-extrabold text-foreground">{formatMoney(base + km * EXAMPLE_KM)}</span>
              </p>
            ) : null}
          </CityGroup>
        );
      })}
      <AddCity
        first={shown.length === 0}
        only={grid.cities.map((city) => city.id).filter((id) => !shown.includes(id))}
        onAdd={(city) => edit((all) => ({ ...all, [city.id]: EMPTY }))}
      />
      {problem ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-[13px] leading-[18px] font-semibold text-destructive">
          {problem}
        </p>
      ) : null}
      <Button onClick={save} disabled={busy || !changed} className="h-12 rounded-full text-base font-black">
        {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
        Enregistrer les tarifs
      </Button>
      <Muted>
        Kwetu Shop prélève sa commission sur chaque course. Un nouveau tarif ne change que les prochains achats.
      </Muted>
    </FormSection>
  );
}

function Amount({
  label,
  value,
  wrong,
  onChange,
}: {
  label: string;
  value: string;
  wrong: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          maxLength={9}
          aria-invalid={wrong || undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-11 rounded-xl bg-card pr-8 text-base"
        />
        <span aria-hidden className="absolute inset-y-0 right-3 grid place-items-center text-sm text-muted-foreground">
          $
        </span>
      </div>
    </div>
  );
}
