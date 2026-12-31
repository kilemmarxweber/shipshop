"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Check, Crosshair, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AddCityButton, AddCountryButton } from "@/components/admin-add-place";
import { findCity, fold, useCities, type CityOption } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getCurrentGeoCoords, reverseGeocode } from "@/lib/browser-geolocation";
import { fetchJson } from "@/lib/fetch-json";
import { composeShopAddress } from "@/lib/shop-address";

export type ShopLocationDraft = {
  /** Null : pays de la ville choisie, sinon celui du compte. */
  countryIso: string | null;
  cityId: string | null;
  commune: string;
  quartier: string;
  avenue: string;
  parcelle: string;
  lat: number | null;
  lng: number | null;
};

export const EMPTY_SHOP_LOCATION: ShopLocationDraft = {
  countryIso: null,
  cityId: null,
  commune: "",
  quartier: "",
  avenue: "",
  parcelle: "",
  lat: null,
  lng: null,
};

/** Champs attendus par les routes boutique. */
export function shopLocationPayload(d: ShopLocationDraft) {
  return {
    cityId: d.cityId,
    commune: d.commune,
    quartier: d.quartier,
    address: composeShopAddress(d.avenue, d.parcelle),
    lat: d.lat ?? undefined,
    lng: d.lng ?? undefined,
  };
}

const inputClass = "h-12 rounded-xl bg-surface-2 text-base sm:text-sm";

type Props = {
  value: ShopLocationDraft;
  onChange: (next: ShopLocationDraft) => void;
  /** Formulaire envoyé sans ville : montrer ce qui manque. */
  showErrors?: boolean;
  withQuartier?: boolean;
};

/** Pays et ville obligatoires, choisis dans les listes ; le reste est libre. */
export function ShopLocationFields({ value, onChange, showErrors = false, withQuartier = false }: Props) {
  const id = useId();
  const { countries, cities, homeCountry, canEdit } = useCities();
  const [citySearch, setCitySearch] = useState("");
  const [locating, setLocating] = useState(false);
  const [communes, setCommunes] = useState<{ cityId: string; names: string[] } | null>(null);

  const city = findCity(cities, value.cityId);
  const countryIso = value.countryIso ?? city?.countryIso ?? homeCountry;
  const country = countries.find((c) => c.iso2 === countryIso) ?? null;

  const countryOptions = useMemo(() => {
    const count = new Map<string, number>();
    for (const c of cities) count.set(c.countryIso, (count.get(c.countryIso) ?? 0) + 1);
    return countries.map((c) => {
      const n = count.get(c.iso2) ?? 0;
      return { id: c.iso2, label: c.name, hint: n ? `${n} ville${n > 1 ? "s" : ""}` : "Pas encore disponible" };
    });
  }, [countries, cities]);
  const cityOptions = useMemo(
    () =>
      cities
        .filter((c) => c.countryIso === country?.iso2)
        .map((c) => ({
          id: c.id,
          label: c.name,
          hint: fold(c.provinceName) === fold(c.name) ? undefined : c.provinceName || undefined,
        })),
    [cities, country?.iso2],
  );
  const closed = country !== null && cityOptions.length === 0;
  // Sans GPS, la boutique est placée au centre-ville : ce n'est pas sa position exacte.
  const exact = value.lat != null && !(city && value.lat === city.lat && value.lng === city.lng);

  const cityId = city?.id;
  useEffect(() => {
    if (!cityId) return;
    let alive = true;
    void fetchJson<{ communes?: { name: string }[] }>(`/api/geo/cities/${encodeURIComponent(cityId)}`).then(
      ({ data }) => alive && setCommunes({ cityId, names: (data?.communes ?? []).map((c) => c.name) }),
    );
    return () => {
      alive = false;
    };
  }, [cityId]);

  /** Le point GPS et la commune désignaient l'ancienne ville. */
  function pickCity(next: string, iso = country?.iso2 ?? null) {
    const moved = value.cityId !== null && value.cityId !== next;
    onChange({
      ...value,
      countryIso: iso,
      cityId: next,
      ...(value.cityId !== next ? { lat: null, lng: null } : {}),
      ...(moved ? { commune: "", quartier: "" } : {}),
    });
  }

  function pickCountry(iso: string) {
    if (iso === country?.iso2) return;
    setCitySearch("");
    onChange({ ...value, countryIso: iso, cityId: null, commune: "", quartier: "", lat: null, lng: null });
  }

  async function locate() {
    setLocating(true);
    try {
      const at = await getCurrentGeoCoords();
      const geo = await reverseGeocode(at.latitude, at.longitude);
      const found: CityOption | null = findCity(cities, geo.cityId);
      if (!found) {
        toast.error(
          geo.city
            ? `Kuetu Shop n’est pas encore disponible à ${geo.city}`
            : "Aucune ville Kuetu Shop à cet endroit : choisissez-la dans la liste",
        );
        return;
      }
      const moved = value.cityId !== null && value.cityId !== found.id;
      onChange({
        ...value,
        countryIso: found.countryIso,
        cityId: found.id,
        commune: moved || !value.commune.trim() ? geo.commune : value.commune,
        quartier: moved ? "" : value.quartier,
        lat: at.latitude,
        lng: at.longitude,
      });
      toast.success(`Position relevée à ${found.name}`);
    } catch {
      toast.error("Position introuvable : autorisez la localisation, ou choisissez la ville à la main");
    } finally {
      setLocating(false);
    }
  }

  const countryMissing = showErrors && !country;
  const cityMissing = showErrors && country !== null && !city && !closed;
  const text = (key: "commune" | "quartier" | "avenue" | "parcelle", label: string, example: string, max: number) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-${key}`}>
        {label} <span className="font-normal text-muted-foreground">(facultatif)</span>
      </Label>
      <Input
        id={`${id}-${key}`}
        list={key === "commune" ? `${id}-communes` : undefined}
        value={value[key]}
        maxLength={max}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        placeholder={example}
        className={inputClass}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-country`}>
            Pays <span className="text-destructive">*</span>
          </Label>
          <SearchSelect
            id={`${id}-country`}
            options={countryOptions}
            value={country?.iso2 ?? null}
            onChange={pickCountry}
            placeholder={countries.length ? "Chercher un pays" : "Chargement…"}
            empty="Aucun pays de ce nom."
            invalid={countryMissing}
            describedBy={countryMissing ? `${id}-country-error` : undefined}
          />
          {countryMissing ? (
            <p id={`${id}-country-error`} role="alert" className="text-xs text-destructive">
              Choisissez le pays
            </p>
          ) : null}
          {canEdit ? <AddCountryButton onAdded={pickCountry} /> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-city`}>
            Ville <span className="text-destructive">*</span>
          </Label>
          <SearchSelect
            // Nouveau pays : la recherche de ville repart de zéro.
            key={country?.iso2 ?? "none"}
            id={`${id}-city`}
            options={cityOptions}
            value={city?.id ?? null}
            onChange={pickCity}
            onSearch={setCitySearch}
            disabled={!country || closed}
            placeholder={!country ? "Choisissez d’abord le pays" : closed ? "Aucune ville" : "Chercher une ville"}
            empty="Ville absente : Kuetu Shop n’y est pas encore disponible."
            invalid={cityMissing}
            describedBy={cityMissing ? `${id}-city-error` : undefined}
          />
          {cityMissing ? (
            <p id={`${id}-city-error`} role="alert" className="text-xs text-destructive">
              Choisissez la ville
            </p>
          ) : null}
          {canEdit && country ? (
            <AddCityButton country={country} search={city ? "" : citySearch} onAdded={(next) => pickCity(next)} />
          ) : null}
        </div>
      </div>

      {closed ? (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-sm">
          {country.name} : Kuetu Shop n’y est pas encore disponible. Vous ne pouvez pas y ouvrir de Business pour le
          moment.
        </p>
      ) : null}

      <button
        type="button"
        disabled={locating || cities.length === 0}
        onClick={() => void locate()}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-border px-3.5 py-2.5 text-left disabled:opacity-60"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          {locating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : exact ? (
            <Check className="size-4" />
          ) : (
            <Crosshair className="size-4" />
          )}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">
            {locating ? "Recherche de la position…" : exact ? "Position exacte enregistrée" : "Je suis dans le Business"}
          </span>
          <span className="block text-xs text-muted-foreground">
            {exact
              ? "Touchez pour la relever à nouveau"
              : "Conseillé : le GPS remplit la ville et rend les frais de livraison exacts"}
          </span>
        </span>
      </button>

      <div className="grid gap-4 sm:grid-cols-2">
        {text("commune", "Commune", "Ex. Gombe", 120)}
        {withQuartier ? text("quartier", "Quartier", "Ex. Révolution", 120) : null}
        {text("avenue", "Avenue", "Ex. Av. du Commerce", 150)}
        {text("parcelle", "N° de parcelle", "Ex. 45", 30)}
      </div>
      <datalist id={`${id}-communes`}>
        {(communes && communes.cityId === cityId ? communes.names : []).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
}
