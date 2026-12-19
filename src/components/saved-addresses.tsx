"use client";

import { useState } from "react";
import { BookmarkPlus, MapPin, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { composeAddress } from "@/lib/address";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import type { AddressState } from "@/components/kinshasa-address-form";

export type SavedAddress = {
  id: string;
  label: string | null;
  cityId: string;
  commune: string | null;
  quartier: string | null;
  avenue: string | null;
  parcelle: string | null;
  lat: number | null;
  lng: number | null;
  contactPhone: string | null;
  isDefault: boolean;
  city: { name: string };
};

export function savedToAddress(a: SavedAddress): AddressState {
  return {
    cityId: a.cityId,
    city: a.city.name,
    commune: a.commune ?? "",
    quartier: a.quartier ?? "",
    avenue: a.avenue ?? "",
    parcelle: a.parcelle ?? "",
    lat: a.lat,
    lng: a.lng,
  };
}

const line = (v: AddressState) => composeAddress(v).toLowerCase();

/** Adresses du compte ; `null` tant qu'elles ne sont pas chargées. */
export async function fetchSavedAddresses(): Promise<SavedAddress[]> {
  const { res, data } = await fetchJson<{ addresses?: SavedAddress[] }>("/api/addresses");
  return res.ok ? (data?.addresses ?? []) : [];
}

type Props = {
  addresses: SavedAddress[];
  onAddresses: (next: SavedAddress[]) => void;
  current: AddressState;
  contactPhone?: string;
  onPick: (address: SavedAddress) => void;
};

export function SavedAddresses({ addresses, onAddresses, current, contactPhone, onPick }: Props) {
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const active = addresses.find((a) => line(savedToAddress(a)) === line(current));
  const canSave = Boolean(current.cityId && (current.commune.trim() || current.lat != null)) && !active;

  async function run(url: string, init: RequestInit, done: string) {
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(url, {
      ...init,
      headers: { "Content-Type": "application/json" },
    });
    if (res.ok) {
      onAddresses(await fetchSavedAddresses());
      toast.success(done);
    } else {
      toast.error(data?.error ?? "Adresse non enregistrée");
    }
    setBusy(false);
    return res.ok;
  }

  async function save() {
    const ok = await run(
      "/api/addresses",
      {
        method: "POST",
        body: JSON.stringify({
          label: label.trim() || null,
          cityId: current.cityId,
          commune: current.commune,
          quartier: current.quartier,
          avenue: current.avenue,
          parcelle: current.parcelle,
          lat: current.lat ?? null,
          lng: current.lng ?? null,
          contactPhone: contactPhone && /^\+[0-9]{8,20}$/.test(contactPhone) ? contactPhone : null,
        }),
      },
      "Adresse enregistrée",
    );
    if (ok) setLabel("");
  }

  async function makeDefault(a: SavedAddress) {
    const { id, city: _city, ...body } = a;
    await run(
      `/api/addresses/${id}`,
      { method: "PUT", body: JSON.stringify({ ...body, isDefault: true }) },
      "Adresse par défaut modifiée",
    );
  }

  async function remove(a: SavedAddress) {
    const ok = await confirm({
      title: "Supprimer cette adresse ?",
      description: composeAddress(savedToAddress(a)),
      confirmLabel: "Supprimer",
    });
    if (ok) await run(`/api/addresses/${a.id}`, { method: "DELETE" }, "Adresse supprimée");
  }

  if (addresses.length === 0 && !canSave) return null;

  return (
    <div className="space-y-2">
      {addresses.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Mes adresses">
          {addresses.map((a) => (
            <li
              key={a.id}
              className={cn(
                "flex items-center gap-1 rounded-xl border pr-1",
                active?.id === a.id ? "border-primary bg-primary/10" : "border-border bg-surface-2",
              )}
            >
              <button
                type="button"
                aria-pressed={active?.id === a.id}
                onClick={() => onPick(a)}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left"
              >
                <MapPin className="size-4 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold">{a.label || a.city.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {composeAddress(savedToAddress(a))}
                  </span>
                </span>
              </button>
              <button
                type="button"
                disabled={busy || a.isDefault}
                onClick={() => void makeDefault(a)}
                aria-label={a.isDefault ? "Adresse par défaut" : "Définir par défaut"}
                className="grid size-9 shrink-0 place-items-center"
              >
                <Star className={cn("size-4", a.isDefault ? "fill-primary text-primary" : "text-muted-foreground")} />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove(a)}
                aria-label="Supprimer l’adresse"
                className="grid size-9 shrink-0 place-items-center text-muted-foreground"
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {canSave ? (
        <div className="flex gap-2">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={40}
            placeholder="Nom : Maison, Bureau…"
            aria-label="Nom de l’adresse"
            className="h-9 bg-surface-2"
          />
          <Button type="button" variant="outline" className="h-9 shrink-0 gap-1.5" disabled={busy} onClick={() => void save()}>
            <BookmarkPlus className="size-4" />
            Enregistrer
          </Button>
        </div>
      ) : null}
      <ConfirmDialog />
    </div>
  );
}
