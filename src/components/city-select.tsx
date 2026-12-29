"use client";

import { useMemo, useSyncExternalStore } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

export type CityOption = {
  id: string;
  name: string;
  countryIso: string;
  provinceId: string;
  provinceName: string;
  lat: number;
  lng: number;
  /** Livraison locale ouverte dans la ville. */
  delivers: boolean;
};

export type CountryOption = {
  iso2: string;
  name: string;
  currency: string;
  dialCode: string;
};

type CityData = {
  countries: CountryOption[];
  cities: CityOption[];
  /** Pays du compte connecté, pour présélectionner. */
  homeCountry: string | null;
  /** Owner ou admin Kwetu Shop : peut ajouter un pays ou une ville. */
  canEdit: boolean;
};

const EMPTY: CityData = { countries: [], cities: [], homeCountry: null, canEdit: false };
let snapshot = EMPTY;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Un seul chargement par visite ; un échec est retenté au prochain affichage. */
function loadCities() {
  pending ??= fetchJson<Partial<CityData>>("/api/geo/cities")
    .then(({ res, data }) => {
      if (!res.ok || !data?.cities) throw new Error("Villes indisponibles");
      snapshot = {
        countries: data.countries ?? [],
        cities: data.cities,
        homeCountry: data.homeCountry ?? null,
        canEdit: data.canEdit === true,
      };
      listeners.forEach((notify) => notify());
    })
    .catch(() => {
      pending = null;
    });
  return pending;
}

/** Après un ajout par l'équipe : toutes les listes affichées se mettent à jour. */
export function refreshCities() {
  pending = null;
  return loadCities();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  void loadCities();
  return () => {
    listeners.delete(notify);
  };
}

export function useCities(): CityData {
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}

export const fold = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Pour chercher dans une liste : « RDC » trouve « RD Congo ». */
export const searchKey = (s: string) => fold(s).replace(/[^\p{L}\p{N}]/gu, "");

/** Ville par identifiant, sinon par nom quand il n'est pas ambigu. */
export function findCity(cities: CityOption[], id?: string | null, name?: string | null) {
  if (id) return cities.find((c) => c.id === id) ?? null;
  const key = fold(name ?? "");
  const hits = key ? cities.filter((c) => fold(c.name) === key) : [];
  return hits.length === 1 ? hits[0]! : null;
}

type Props = {
  id?: string;
  cityId?: string | null;
  cityName?: string | null;
  onChange: (city: CityOption) => void;
  className?: string;
  disabled?: boolean;
  /** Texte du champ vide. */
  placeholder?: string;
  /** Seulement ces villes ; absent : toutes. */
  only?: string[];
  "aria-label"?: string;
};

/** Ville du référentiel, groupée par pays. */
export function CitySelect({
  id,
  cityId,
  cityName,
  onChange,
  className,
  disabled,
  placeholder = "Choisir la ville",
  only,
  "aria-label": label,
}: Props) {
  const { countries, cities } = useCities();
  const selected = findCity(cities, cityId, cityName);
  const groups = useMemo(
    () =>
      countries
        .map((c) => ({
          ...c,
          cities: cities.filter((v) => v.countryIso === c.iso2 && (!only || only.includes(v.id))),
        }))
        .filter((g) => g.cities.length > 0),
    [countries, cities, only],
  );
  // Nom relevé par GPS mais absent de la liste : on le dit au lieu de le cacher.
  const unknown = !selected && cityName?.trim() && cities.length > 0;

  return (
    <select
      id={id}
      aria-label={label}
      disabled={disabled}
      value={selected?.id ?? ""}
      onChange={(e) => {
        const city = cities.find((c) => c.id === e.target.value);
        if (city) onChange(city);
      }}
      className={cn(
        "flex h-11 w-full min-w-0 rounded-lg border border-input bg-surface-2 px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      <option value="" disabled>
        {unknown
          ? `${cityName} — ville pas encore proposée`
          : cities.length === 0
            ? cityName || "Chargement…"
            : placeholder}
      </option>
      {groups.map((g) => (
        <optgroup key={g.iso2} label={g.name}>
          {g.cities.map((c) => (
            <option key={c.id} value={c.id}>
              {!c.provinceName || fold(c.provinceName) === fold(c.name) ? c.name : `${c.name} · ${c.provinceName}`}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
