"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CityOption } from "@/components/city-select";
import { usdToCents } from "@/lib/amount-input";
import { fetchJson } from "@/lib/fetch-json";

const EMPTY = { commune: "", base: "", perKm: "", flat: "", lat: "", lng: "", kind: "CENTER", mode: "PER_KM" };

/** Ouvre la livraison locale dans une commune. Seule l'équipe fixe les tarifs. */
export function AdminNewZone({ city, onCreated }: { city: CityOption; onCreated: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const perKm = form.mode === "PER_KM";
  const ready = form.commune.trim() && (perKm ? form.base.trim() && form.perKm.trim() : form.flat.trim());

  async function create() {
    const at = (raw: string, fallback: number) => (raw.trim() ? Number(raw.replace(",", ".")) : fallback);
    const centerLat = at(form.lat, city.lat);
    const centerLng = at(form.lng, city.lng);
    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) {
      toast.error("Coordonnées invalides");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>("/api/admin/delivery-zones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cityId: city.id,
        name: form.commune.trim(),
        commune: form.commune.trim(),
        kind: form.kind,
        pricingMode: form.mode,
        baseCents: perKm ? usdToCents(form.base) : 0,
        ratePerKmCents: perKm ? usdToCents(form.perKm) : 0,
        flatCents: perKm ? null : usdToCents(form.flat),
        centerLat,
        centerLng,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Zone non créée");
      return;
    }
    toast.success(`Livraison ouverte : ${form.commune.trim()}, ${city.name}`);
    setForm(EMPTY);
    onCreated();
  }

  const field = (key: "commune" | "base" | "perKm" | "flat" | "lat" | "lng", label: string) => (
    <Input className="h-10" placeholder={label} aria-label={label} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
  );
  const selectClass = "flex h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm";

  return (
    <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
      <p className="text-xs font-semibold">Nouvelle zone · {city.name}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">{field("commune", "Commune")}</div>
        <select className={selectClass} aria-label="Type de zone" value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
          <option value="CENTER">Zone centrale</option>
          <option value="REMOTE">Zone éloignée</option>
        </select>
        <select className={selectClass} aria-label="Mode de tarif" value={form.mode} onChange={(e) => set({ mode: e.target.value })}>
          <option value="PER_KM">Tarif au km</option>
          <option value="FLAT_ZONE">Forfait zone</option>
          <option value="COMMUNE">Forfait commune</option>
        </select>
        {perKm ? (
          <>
            {field("base", "Base ($)")}
            {field("perKm", "$ par km")}
          </>
        ) : (
          <div className="col-span-2">{field("flat", "Forfait ($)")}</div>
        )}
        {field("lat", "Latitude (centre-ville par défaut)")}
        {field("lng", "Longitude")}
      </div>
      <Button type="button" className="w-full gap-1.5" disabled={busy || !ready} onClick={() => void create()}>
        <Plus className="size-3.5" /> Ouvrir la zone
      </Button>
    </div>
  );
}
