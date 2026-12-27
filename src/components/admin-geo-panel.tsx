"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { AddCityButton } from "@/components/admin-add-place";
import { refreshCities } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

type Country = { iso2: string; name: string; currency: string; dialCode: string; isActive: boolean };
type Province = { id: string; countryIso: string; name: string };
type City = {
  id: string;
  countryIso: string;
  provinceId: string | null;
  name: string;
  lat: number;
  lng: number;
  isActive: boolean;
  _count: { shops: number; zones: number };
};
type Geo = { countries: Country[]; provinces: Province[]; cities: City[] };
type Kind = "city" | "province" | "country";

const selectClass = "flex h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm";
const FIELDS: Record<Kind, { key: string; label: string; numeric?: boolean; optional?: boolean }[]> = {
  city: [
    { key: "name", label: "Nom de la ville" },
    { key: "lat", label: "Latitude du centre", numeric: true },
    { key: "lng", label: "Longitude du centre", numeric: true },
  ],
  province: [
    { key: "id", label: "Code ISO (ex. CD-KN)" },
    { key: "name", label: "Nom de la province" },
  ],
  country: [
    { key: "iso2", label: "Code ISO à 2 lettres" },
    { key: "iso3", label: "Code ISO à 3 lettres" },
    { key: "name", label: "Nom du pays" },
    { key: "currency", label: "Devise (ex. XAF)" },
    { key: "dialCode", label: "Indicatif (ex. +242)" },
    { key: "timezone", label: "Fuseau (facultatif, ex. Africa/Brazzaville)", optional: true },
  ],
};

/** Pays, provinces et villes : ajout et activation. */
export function AdminGeoPanel({ onOpenZones }: { onOpenZones: (cityId: string) => void }) {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [country, setCountry] = useState("CD");
  const [kind, setKind] = useState<Kind>("city");
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      fetchJson<Geo & { error?: string }>("/api/admin/geo").then(({ res, data }) => {
        if (res.ok && data?.cities) setGeo(data);
        else toast.error(data?.error ?? "Référentiel indisponible");
      }),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function send(method: "POST" | "PATCH", body: object, done: string) {
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>("/api/admin/geo", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      toast.success(done);
      await Promise.all([load(), refreshCities()]);
    } else toast.error(data?.error ?? "Échec");
    setBusy(false);
    return res.ok;
  }

  async function add() {
    const values: Record<string, string | number> = {};
    for (const f of FIELDS[kind]) {
      const raw = (form[f.key] ?? "").trim();
      if (!raw && f.optional) continue;
      const value = f.numeric ? Number(raw.replace(",", ".") || NaN) : raw;
      if (value === "" || Number.isNaN(value)) {
        toast.error(`À remplir : ${f.label}`);
        return;
      }
      values[f.key] = value;
    }
    const place =
      kind === "city" ? { countryIso: country, province: form.provinceId ? { id: form.provinceId } : null } : {};
    if (await send("POST", { kind, ...values, ...place }, "Ajouté")) setForm({});
  }

  if (!geo) return <p className="py-6 text-center text-sm text-muted-foreground">Chargement…</p>;
  const provinces = geo.provinces.filter((p) => p.countryIso === country);
  const cities = geo.cities.filter((c) => c.countryIso === country);
  const current = geo.countries.find((c) => c.iso2 === country);
  // Pays ouverts d'abord : les autres n'ont encore aucune ville.
  const cityCount = (iso: string) => geo.cities.filter((c) => c.countryIso === iso).length;
  const countryOptions = geo.countries
    .map((c) => ({ c, n: cityCount(c.iso2) }))
    .sort((a, b) => Number(b.n > 0) - Number(a.n > 0) || a.c.name.localeCompare(b.c.name, "fr"))
    .map(({ c, n }) => ({
      id: c.iso2,
      label: c.name,
      hint: [n ? `${n} ville${n > 1 ? "s" : ""}` : "Aucune ville", c.currency, c.isActive ? "" : "désactivé"]
        .filter(Boolean)
        .join(" · "),
    }));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchSelect
            options={countryOptions}
            value={country}
            onChange={(iso) => {
              setCountry(iso);
              setForm({});
            }}
            placeholder="Chercher un pays"
            empty="Aucun pays de ce nom."
          />
        </div>
        {current ? (
          <Button
            type="button"
            variant="outline"
            className="h-12 shrink-0"
            disabled={busy}
            onClick={async () => {
              if (current.isActive && !(await askConfirm({ title: "Désactiver ce pays ?", confirmLabel: "Désactiver" }))) return;
              void send("PATCH", { kind: "country", id: current.iso2, isActive: !current.isActive }, "Pays mis à jour");
            }}
          >
            {current.isActive ? "Désactiver" : "Activer"}
          </Button>
        ) : null}
      </div>

      {current ? <AddCityButton country={current} search="" onAdded={() => void load()} /> : null}
      {cities.length === 0 ? (
        <p className="rounded-xl border border-border px-3 py-4 text-sm text-muted-foreground">
          Aucune ville : personne ne peut encore ouvrir de boutique dans ce pays.
        </p>
      ) : null}

      <ul className="grid gap-2 sm:grid-cols-2">
        {cities.map((c) => (
          <li key={c.id} className={cn("flex items-center gap-2 rounded-xl border border-border p-3", !c.isActive && "opacity-60")}>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{c.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {[
                  geo.provinces.find((p) => p.id === c.provinceId)?.name,
                  `${c._count.shops} boutique${c._count.shops > 1 ? "s" : ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <button type="button" className="text-[11px] font-semibold text-primary underline" onClick={() => onOpenZones(c.id)}>
                {c._count.zones > 0 ? `${c._count.zones} zone${c._count.zones > 1 ? "s" : ""} de livraison` : "Aucune zone — ouvrir la livraison"}
              </button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 shrink-0 text-[11px]"
              disabled={busy}
              onClick={async () => {
                if (c.isActive && !(await askConfirm({ title: `Désactiver ${c.name} ?`, confirmLabel: "Désactiver" }))) return;
                void send("PATCH", { kind: "city", id: c.id, isActive: !c.isActive }, c.isActive ? "Ville désactivée" : "Ville activée");
              }}
            >
              {c.isActive ? "Désactiver" : "Activer"}
            </Button>
          </li>
        ))}
      </ul>

      <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold">Ajouter à la main</p>
          {(["city", "province", "country"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => { setKind(k); setForm({}); }}
              className={cn("h-8 rounded-lg px-3 text-xs font-semibold", kind === k ? "bg-primary text-primary-foreground" : "border border-border")}
            >
              {k === "city" ? "Ville" : k === "province" ? "Province" : "Pays"}
            </button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {kind === "city" ? (
            <select className={selectClass} aria-label="Province" value={form.provinceId ?? ""} onChange={(e) => setForm({ ...form, provinceId: e.target.value })}>
              <option value="">Sans province</option>
              {provinces.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          ) : null}
          {FIELDS[kind].map((f) => (
            <Input
              key={f.key}
              className="h-10"
              inputMode={f.numeric ? "text" : undefined}
              placeholder={f.label}
              aria-label={f.label}
              value={form[f.key] ?? ""}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            />
          ))}
        </div>
        <Button type="button" className="w-full gap-1.5" disabled={busy} onClick={() => void add()}>
          <Plus className="size-3.5" /> Ajouter
        </Button>
      </div>
    </div>
  );
}
