"use client";

import { useState } from "react";
import { Loader2, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { refreshCities, type CountryOption } from "@/components/city-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchJson } from "@/lib/fetch-json";
import type { PlaceHit } from "@/lib/geo/place-search";

const triggerClass = "inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-primary";

async function post(body: object) {
  const { res, data } = await fetchJson<{ error?: string; city?: { id: string }; country?: { iso2: string } }>(
    "/api/admin/geo",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!res.ok) {
    toast.error(data?.error ?? "Ajout impossible");
    return null;
  }
  await refreshCities();
  return data;
}

/** Équipe Kuetu Shop : ouvre une ville. Position et province viennent de la recherche. */
export function AddCityButton({
  country,
  search,
  onAdded,
}: {
  country: CountryOption;
  /** Nom déjà tapé dans la liste. */
  search: string;
  onAdded: (cityId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [places, setPlaces] = useState<PlaceHit[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function find(text: string) {
    if (text.trim().length < 2) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ places?: PlaceHit[]; error?: string }>(
      `/api/admin/geo/search?${new URLSearchParams({ country: country.iso2, q: text.trim() })}`,
    );
    setBusy(false);
    if (!res.ok) toast.error(data?.error ?? "Recherche indisponible");
    setPlaces(res.ok ? (data?.places ?? []) : null);
  }

  async function add(place: PlaceHit) {
    setBusy(true);
    const done = await post({ kind: "city", countryIso: country.iso2, ...place });
    setBusy(false);
    if (!done?.city) return;
    toast.success(`${place.name} ajoutée`);
    setOpen(false);
    onAdded(done.city.id);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        setName(search);
        setPlaces(null);
        void find(search);
      }}
    >
      <DialogTrigger className={triggerClass}>
        <Plus className="size-3.5" /> Ajouter une ville
      </DialogTrigger>
      <DialogContent className="bg-surface">
        <DialogHeader>
          <DialogTitle>Ajouter une ville · {country.name}</DialogTitle>
          <DialogDescription>
            La ville sera proposée à tous. La livraison y reste fermée tant qu’aucune zone n’est ouverte.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // Portail React : sans ça, le formulaire de la boutique serait envoyé.
            e.stopPropagation();
            void find(name);
          }}
        >
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom de la ville"
            aria-label="Nom de la ville"
            className="h-11 bg-surface-2"
          />
          <Button type="submit" className="h-11 shrink-0 gap-1.5" disabled={busy || name.trim().length < 2}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
            Chercher
          </Button>
        </form>
        {places ? (
          places.length > 0 ? (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
              {places.map((p) => (
                <li key={`${p.lat},${p.lng}`}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void add(p)}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-surface-2 px-3 py-2 text-left disabled:opacity-50"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{p.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {[p.province?.name, `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <Plus className="size-4 shrink-0 text-primary" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Aucune ville de ce nom trouvée ({country.name}). Vérifiez l’orthographe.</p>
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const COUNTRY_FIELDS = [
  ["name", "Nom du pays", "Ex. Gabon"],
  ["iso2", "Code à 2 lettres", "GA"],
  ["iso3", "Code à 3 lettres", "GAB"],
  ["currency", "Devise", "XAF"],
  ["dialCode", "Indicatif", "+241"],
] as const;

/** Équipe Kuetu Shop : ajoute un pays absent de la liste. */
export function AddCountryButton({ onAdded }: { onAdded: (iso2: string) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={triggerClass}>
        <Plus className="size-3.5" /> Ajouter un pays
      </DialogTrigger>
      <DialogContent className="bg-surface">
        <DialogHeader>
          <DialogTitle>Ajouter un pays</DialogTitle>
          <DialogDescription>Tous les pays reconnus sont déjà dans la liste : vérifiez d’abord son nom.</DialogDescription>
        </DialogHeader>
        <form
          className="grid grid-cols-2 gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            e.stopPropagation();
            setBusy(true);
            const done = await post({ kind: "country", ...form });
            setBusy(false);
            if (!done?.country) return;
            toast.success("Pays ajouté");
            setOpen(false);
            setForm({});
            onAdded(done.country.iso2);
          }}
        >
          {COUNTRY_FIELDS.map(([key, label, example]) => (
            <div key={key} className="space-y-1.5 first:col-span-2">
              <Label htmlFor={`new-country-${key}`}>{label}</Label>
              <Input
                id={`new-country-${key}`}
                required
                value={form[key] ?? ""}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                placeholder={example}
                className="h-11 bg-surface-2"
              />
            </div>
          ))}
          <Button type="submit" disabled={busy} className="col-span-2 h-11">
            {busy ? "Ajout…" : "Ajouter le pays"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
