"use client";

/**
 * Pays de l'appareil pour pré-remplir l'indicatif (port de
 * `ShipShop/src/device-country.ts`).
 *
 * 1. Position déjà autorisée (Permissions API : Chrome, Firefox, Safari ≥ 16)
 *    → géocodage inverse ShipShop, valable 6 h. On ne DEMANDE jamais la
 *    position juste pour un champ téléphone.
 * 2. Sinon : fuseau horaire, puis langue du navigateur, puis RDC.
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_ISO, countryByIso } from "@/lib/phone";

const KEY = "ss.deviceCountry.v1";
const FRESH_MS = 6 * 60 * 60 * 1000;
const LOCATE_TIMEOUT_MS = 8_000;

type Cached = { iso: string; at: number; source: "location" | "guess" };

/** Fuseau horaire → pays : repli quand la position n'est pas disponible. */
const TZ_COUNTRY: Record<string, string> = {
  "Africa/Kinshasa": "CD",
  "Africa/Lubumbashi": "CD",
  "Africa/Brazzaville": "CG",
  "Africa/Kigali": "RW",
  "Africa/Bujumbura": "BI",
  "Africa/Kampala": "UG",
  "Africa/Nairobi": "KE",
  "Africa/Dar_es_Salaam": "TZ",
  "Africa/Luanda": "AO",
  "Africa/Lusaka": "ZM",
  "Africa/Harare": "ZW",
  "Africa/Douala": "CM",
  "Africa/Libreville": "GA",
  "Africa/Malabo": "GQ",
  "Africa/Bangui": "CF",
  "Africa/Ndjamena": "TD",
  "Africa/Juba": "SS",
  "Africa/Lagos": "NG",
  "Africa/Accra": "GH",
  "Africa/Dakar": "SN",
  "Africa/Abidjan": "CI",
  "Africa/Bamako": "ML",
  "Africa/Ouagadougou": "BF",
  "Africa/Niamey": "NE",
  "Africa/Porto-Novo": "BJ",
  "Africa/Lome": "TG",
  "Africa/Conakry": "GN",
  "Africa/Casablanca": "MA",
  "Africa/Algiers": "DZ",
  "Africa/Tunis": "TN",
  "Africa/Cairo": "EG",
  "Africa/Johannesburg": "ZA",
  "Africa/Addis_Ababa": "ET",
  "Africa/Maputo": "MZ",
  "Europe/Paris": "FR",
  "Europe/Brussels": "BE",
  "Europe/Berlin": "DE",
  "Europe/London": "GB",
  "Europe/Zurich": "CH",
  "Europe/Luxembourg": "LU",
  "Europe/Amsterdam": "NL",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Europe/Lisbon": "PT",
  "Europe/Istanbul": "TR",
  "Asia/Dubai": "AE",
  "Asia/Shanghai": "CN",
  "Asia/Kolkata": "IN",
  "America/Sao_Paulo": "BR",
  "America/Toronto": "CA",
  "America/Montreal": "CA",
  "America/Vancouver": "CA",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
};

function fromTimezone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return TZ_COUNTRY[tz] ?? null;
  } catch {
    return null;
  }
}

function fromLocale() {
  try {
    const tags = [...(navigator.languages ?? []), navigator.language];
    for (const tag of tags) {
      const region = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(tag ?? "")?.[1];
      if (region && countryByIso(region)) return region.toUpperCase();
    }
  } catch {
    /* ignore */
  }
  return null;
}

function readCache(): Cached | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const row = JSON.parse(raw) as Cached;
    return countryByIso(row.iso) ? row : null;
  } catch {
    return null; // Safari privé, stockage bloqué…
  }
}

function writeCache(row: Cached) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(row));
  } catch {
    /* ignore */
  }
}

let current: string | null = null;
const listeners = new Set<() => void>();

/** Meilleure estimation immédiate (sans réseau ni permission). */
export function guessCountryIso(): string {
  if (typeof window === "undefined") return DEFAULT_ISO;
  current ??= readCache()?.iso ?? fromTimezone() ?? fromLocale() ?? DEFAULT_ISO;
  return current;
}

async function geolocationGranted() {
  try {
    if (!navigator.permissions?.query) return false;
    const status = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

function currentCoords() {
  return new Promise<GeolocationCoordinates | null>((resolve) => {
    if (!("geolocation" in navigator)) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position.coords),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: LOCATE_TIMEOUT_MS, maximumAge: FRESH_MS },
    );
  });
}

let refining: Promise<void> | null = null;

/** Affine avec la position si elle est DÉJÀ autorisée ; notifie les champs ouverts. */
function refine() {
  if (refining || typeof window === "undefined") return;
  const cached = readCache();
  if (cached?.source === "location" && Date.now() - cached.at < FRESH_MS) return;
  refining = (async () => {
    if (!(await geolocationGranted())) return;
    const coords = await currentCoords();
    if (!coords) return;
    const res = await fetch(
      `/api/geo/reverse?lat=${encodeURIComponent(String(coords.latitude))}&lng=${encodeURIComponent(String(coords.longitude))}`,
    ).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as { countryCode?: string } | null) : null;
    const iso = data?.countryCode?.toUpperCase();
    if (!iso || !countryByIso(iso)) return;
    writeCache({ iso, at: Date.now(), source: "location" });
    if (iso !== current) {
      current = iso;
      for (const listener of listeners) listener();
    }
  })().finally(() => {
    refining = null;
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  refine();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Code ISO du pays de l'appareil. `null` au rendu serveur (le premier rendu
 * client prend le relais, sans écart d'hydratation).
 */
export function useDeviceCountryIso(): string | null {
  return useSyncExternalStore(subscribe, guessCountryIso, () => null);
}
