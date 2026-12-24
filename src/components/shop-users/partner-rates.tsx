"use client";

import { Card, Muted } from "@/components/shop-users/ui";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCallback, useEffect, useState } from "react";

type Grid = {
  rates: { cityId: string; baseCents: number; ratePerKmCents: number }[];
  cities: { id: string; name: string }[];
};
type Draft = Record<string, { base: string; km: string }>;

const cents = (value: string) => Math.max(0, Math.round(Number(value.replace(",", ".")) * 100) || 0);

async function call(url: string, init?: RequestInit): Promise<Grid> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? "Tarifs indisponibles");
  return data as Grid;
}

function draftOf(grid: Grid): Draft {
  return Object.fromEntries(
    grid.rates.map((r) => [r.cityId, { base: String(r.baseCents / 100), km: String(r.ratePerKmCents / 100) }]),
  );
}

/** Grille de la société de livraison : un tarif à la distance par ville. */
export function PartnerRates({ partnerId }: { partnerId: string }) {
  const [grid, setGrid] = useState<Grid | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failed, setFailed] = useState(false);
  const { busy, act } = usePeopleAction();
  const url = `/api/partners/${encodeURIComponent(partnerId)}/rates`;

  const show = useCallback((next: Grid) => {
    setGrid(next);
    setDraft(draftOf(next));
  }, []);

  useEffect(() => {
    call(url).then(show, () => setFailed(true));
  }, [url, show]);

  if (!grid) return <Muted>{failed ? "Tarifs indisponibles." : "Chargement…"}</Muted>;

  const save = () =>
    act(async () => {
      const rates = Object.entries(draft).map(([cityId, row]) => ({
        cityId,
        baseCents: cents(row.base),
        ratePerKmCents: cents(row.km),
      }));
      show(await call(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rates }) }));
      return "Tarifs enregistrés";
    });

  return (
    <>
      <Muted>Prix d’une course : prise en charge + prix par km entre la boutique et le client. ShipShop prélève sa commission sur chaque course. Ville vide : le tarif de zone s’applique. Les nouveaux achats seulement.</Muted>
      {grid.cities.map((city) => {
        const row = draft[city.id] ?? { base: "", km: "" };
        const set = (key: "base" | "km", value: string) =>
          setDraft((all) => ({ ...all, [city.id]: { ...row, [key]: value } }));
        return (
          <Card key={city.id}>
            <p className="text-[15px] leading-5 font-extrabold">{city.name}</p>
            <div className="flex gap-3">
              <label className="flex-1 text-xs text-muted-foreground">
                Prise en charge (USD)
                <Input inputMode="decimal" value={row.base} onChange={(e) => set("base", e.target.value)} />
              </label>
              <label className="flex-1 text-xs text-muted-foreground">
                Prix par km (USD)
                <Input inputMode="decimal" value={row.km} onChange={(e) => set("km", e.target.value)} />
              </label>
            </div>
          </Card>
        );
      })}
      <Button onClick={save} disabled={busy}>
        Enregistrer les tarifs
      </Button>
    </>
  );
}
