"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { Crosshair, Loader2, MapPinned } from "lucide-react";
import { toast } from "sonner";
import { fetchJson } from "@/lib/fetch-json";
import {
  composeAddress,
  composeAddressLine,
  parseAddressLine,
} from "@/lib/address";
import {
  getCurrentGeoCoords,
  reverseGeocode,
} from "@/lib/browser-geolocation";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CitySelect, findCity, useCities, type CityOption } from "@/components/city-select";

const AddressMapPicker = dynamic(() => import("@/components/address-map-picker"), {
  ssr: false,
  loading: () => (
    <div className="grid h-[240px] place-items-center rounded-2xl border border-border bg-surface-2">
      <Loader2 className="size-6 animate-spin text-primary" />
    </div>
  ),
});

export type AddressState = {
  /** Ville du référentiel ; absent tant qu'elle n'est pas choisie. */
  cityId?: string | null;
  city: string;
  commune: string;
  quartier: string;
  avenue: string;
  parcelle: string;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
};

export const EMPTY_ADDRESS: AddressState = {
  cityId: null,
  city: "",
  commune: "",
  quartier: "",
  avenue: "",
  parcelle: "",
};

type Commune = {
  name: string;
  quartiers: string[];
  avenues: string[];
};

type Props = {
  value: AddressState;
  onChange: (v: AddressState) => void;
  showPreview?: boolean;
  /** Affiche carte + GPS (livraison) */
  enableMap?: boolean;
  /** GPS + quartier + point de repère */
  compact?: boolean;
  /** Lance le GPS à l’affichage (Livrer ici) */
  autoLocate?: boolean;
  /** Ville déjà choisie : le GPS et la carte n'en changent pas. */
  keepCity?: boolean;
  /** Ville non modifiable. */
  cityLocked?: boolean;
  /** Fiche livreur ou partenaire : GPS en premier, grands boutons, lieux connus à toucher. */
  roomy?: boolean;
};

/** Vue de la carte tant qu'aucune ville ni position n'est connue. */
const MAP_START = { lat: -4.325, lng: 15.322 };

function fold(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function placeKey(s: string) {
  return fold(s)
    .replace(/^(la|le|les)\s+/, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchCommune(name: string, communes: Commune[]) {
  const n = placeKey(name);
  if (!n) return undefined;
  return communes.find((c) => placeKey(c.name) === n);
}

function matchInList(needle: string, list: string[]) {
  const n = fold(needle);
  if (!n) return "";
  return (
    list.find((item) => fold(item) === n) ??
    list.find((item) => fold(item).includes(n) || n.includes(fold(item))) ??
    needle
  );
}

/** Lieux du catalogue, à toucher : la liste du navigateur passe inaperçue sur téléphone. */
function PlaceChips({
  label,
  names,
  text,
  onPick,
}: {
  label: string;
  names: string[];
  text: string;
  onPick: (name: string) => void;
}) {
  const typed = placeKey(text);
  // Lieu déjà choisi : plus rien à proposer.
  if (names.some((name) => placeKey(name) === typed)) return null;
  const rows = names.filter((name) => placeKey(name).includes(typed));
  if (rows.length === 0) return null;
  return (
    <div className="flex gap-1.5 overflow-x-auto pt-1 pb-0.5 [scrollbar-width:none]" role="group" aria-label={label}>
      {rows.map((name) => (
        <button
          key={name}
          type="button"
          // Le champ garde le focus : pas de fermeture du clavier entre deux choix.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(name)}
          className="h-9 shrink-0 cursor-pointer rounded-full border border-border bg-surface-2 px-3 text-xs font-semibold"
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** Adresse dans une ville du référentiel (le nom du composant est historique). */
export function KinshasaAddressForm({
  value,
  onChange,
  showPreview = true,
  enableMap = true,
  compact = false,
  autoLocate = false,
  keepCity = false,
  cityLocked = false,
  roomy = false,
}: Props) {
  const { cities } = useCities();
  const city = findCity(cities, value.cityId, value.city);
  const cityId = city?.id ?? null;
  const [catalog, setCatalog] = useState<{ cityId: string; communes: Commune[] } | null>(null);
  // Catalogue d'une autre ville (chargement en cours, ville changée) : ignoré.
  const communes = useMemo(
    () => (catalog && catalog.cityId === cityId ? catalog.communes : []),
    [catalog, cityId],
  );
  const [locating, setLocating] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [lineFocused, setLineFocused] = useState(false);
  const [addressLine, setAddressLine] = useState(() =>
    composeAddressLine(value),
  );

  useEffect(() => {
    if (lineFocused) return;
    setAddressLine(composeAddressLine(value));
  }, [
    lineFocused,
    value.city,
    value.commune,
    value.quartier,
    value.avenue,
    value.parcelle,
  ]);

  useEffect(() => {
    if (!cityId) return;
    let alive = true;
    fetchJson<{ communes?: Commune[] }>(`/api/geo/cities/${encodeURIComponent(cityId)}`)
      .then(({ data }) => alive && setCatalog({ cityId, communes: data?.communes ?? [] }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [cityId]);

  /** Changer de ville efface l'adresse et le GPS : ils désignaient l'ancienne. */
  function pickCity(next: CityOption) {
    if (next.id === cityId) return;
    onChange({ ...EMPTY_ADDRESS, cityId: next.id, city: next.name, lat: null, lng: null, accuracyM: null });
  }

  function inCatalog(list: string[], name: string) {
    const n = fold(name);
    return Boolean(n) && list.some((item) => fold(item) === n);
  }

  async function saveIfNew(next: AddressState, notify = false) {
    const at = findCity(cities, next.cityId, next.city);
    const commune = next.commune.trim();
    const known = communes.find((c) => fold(c.name) === fold(commune));
    if (!at || at.id !== cityId || !known) return;
    const quartier = next.quartier.trim();
    const avenue = next.avenue.trim();
    const isNewQuartier = Boolean(quartier && !inCatalog(known.quartiers, quartier));
    const isNewAvenue = Boolean(avenue && !inCatalog(known.avenues, avenue));
    if (!isNewQuartier && !isNewAvenue) return;

    const { res, data } = await fetchJson<{
      communes?: Commune[];
      error?: string;
    }>(`/api/geo/cities/${encodeURIComponent(at.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commune,
        quartier: quartier || undefined,
        avenue: avenue || undefined,
        lat: next.lat,
        lng: next.lng,
      }),
    });
    if (!res.ok) return;
    if (data?.communes) setCatalog({ cityId: at.id, communes: data.communes });
    if (notify) {
      toast.success("Nouveau lieu enregistré — il sera proposé la prochaine fois");
    }
  }

  const communesForSelect = useMemo(() => {
    const extraCommune =
      value.commune && !communes.some((c) => c.name === value.commune)
        ? [
            {
              name: value.commune,
              quartiers: value.quartier ? [value.quartier] : [],
              avenues: value.avenue ? [value.avenue] : [],
            } satisfies Commune,
          ]
        : [];
    return [...extraCommune, ...communes].map((c) => {
      if (c.name !== value.commune) return c;
      const quartiers =
        value.quartier && !c.quartiers.includes(value.quartier)
          ? [value.quartier, ...c.quartiers]
          : c.quartiers;
      const avenues =
        value.avenue && !c.avenues.includes(value.avenue)
          ? [value.avenue, ...c.avenues]
          : c.avenues;
      return { ...c, quartiers, avenues };
    });
  }, [communes, value.commune, value.quartier, value.avenue]);

  const selected = useMemo(
    () => communesForSelect.find((c) => c.name === value.commune),
    [communesForSelect, value.commune],
  );

  const preview = composeAddress({
    city: value.city,
    commune: value.commune,
    quartier: value.quartier,
    avenue: value.avenue,
    parcelle: value.parcelle,
  });

  const mapLat = value.lat ?? city?.lat ?? MAP_START.lat;
  const mapLng = value.lng ?? city?.lng ?? MAP_START.lng;

  /** Faux : position refusée, rien n'a changé. */
  async function applyCoords(lat: number, lng: number, accuracy?: number) {
    try {
      const geo = await reverseGeocode(lat, lng);
      const at = findCity(cities, geo.cityId) ?? null;
      const moved = (at?.id ?? null) !== cityId;
      if (moved && keepCity && city) {
        toast.error(
          `Cette position n'est pas à ${city.name}${geo.city ? ` (${geo.city})` : ""}. Placez le point sur la carte.`,
        );
        setShowMap(true);
        return false;
      }
      // Catalogue chargé : celui de l'ancienne ville si le GPS en désigne une autre.
      const matched = moved ? undefined : matchCommune(geo.commune, communes);
      const keep = (text: string) => (moved ? "" : text);
      const communeName = matched?.name || geo.commune || keep(value.commune);
      const quartier = geo.quartier
        ? matchInList(geo.quartier, matched?.quartiers ?? [])
        : keep(value.quartier);
      const avenue = geo.avenue
        ? matchInList(geo.avenue, matched?.avenues ?? [])
        : keep(value.avenue);
      const parcelle = geo.houseNumber || keep(value.parcelle);

      const next: AddressState = {
        ...value,
        cityId: at?.id ?? geo.cityId,
        city: at?.name ?? geo.city,
        commune: communeName,
        quartier,
        avenue,
        parcelle,
        lat,
        lng,
        accuracyM: accuracy ?? null,
      };
      onChange(next);
      if (!compact) setShowMap(true);
      void saveIfNew(next);
      if (!compact && !geo.houseNumber) {
        toast.message("Numéro non trouvé — saisissez-le manuellement");
      }
      return true;
    } catch {
      onChange({
        ...value,
        lat,
        lng,
        accuracyM: accuracy ?? null,
      });
      toast.error(
        "Position GPS OK — commune / quartier à compléter à la main",
      );
      return true;
    }
  }

  async function captureGps() {
    setLocating(true);
    try {
      const coords = await getCurrentGeoCoords();
      const applied = await applyCoords(coords.latitude, coords.longitude, coords.accuracy);
      if (applied) {
        toast.success(
          coords.accuracy
            ? `Position précise (~${Math.round(coords.accuracy)} m)`
            : "Position enregistrée",
        );
      }
    } catch {
      toast.error("Impossible d'obtenir le GPS — activez la localisation");
    } finally {
      setLocating(false);
    }
  }

  useEffect(() => {
    if (!autoLocate) return;
    if (value.lat != null && value.lng != null) return;
    void captureGps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLocate]);

  function patch(partial: Partial<AddressState>) {
    onChange({ ...value, ...partial });
  }

  if (compact) {
    return (
      <div className="space-y-3">
        <Button
          type="button"
          className="h-11 w-full gap-2"
          variant="secondary"
          disabled={locating}
          onClick={() => void captureGps()}
        >
          {locating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Crosshair className="size-4" />
          )}
          {locating ? "GPS…" : "Livrer ici (GPS)"}
        </Button>
        {value.lat != null && value.lng != null ? (
          <p className="text-[11px] text-trust">
            Position OK
            {value.accuracyM != null
              ? ` · ~${Math.round(value.accuracyM)} m`
              : ""}
            {value.city || value.commune
              ? ` · ${[value.city, value.commune].filter(Boolean).join(" · ")}`
              : ""}
          </p>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="addr-city-c">Ville</Label>
          <CitySelect id="addr-city-c" cityId={value.cityId} cityName={value.city} onChange={pickCity} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-commune-c">Commune</Label>
          <Input
            id="addr-commune-c"
            autoComplete="off"
            value={value.commune}
            onChange={(e) => {
              const commune = e.target.value;
              const known = communes.some((c) => c.name === commune);
              patch(
                known && commune !== value.commune
                  ? { commune, quartier: "", avenue: "" }
                  : { commune },
              );
            }}
            placeholder="Commune"
            className="h-11 bg-surface-2"
            onBlur={() => void saveIfNew(value, true)}
          />
          <PlaceChips
            label="Communes proposées"
            names={communes.map((c) => c.name)}
            text={value.commune}
            onPick={(commune) => patch({ commune, quartier: "", avenue: "" })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-quartier-c">Quartier</Label>
          <Input
            id="addr-quartier-c"
            autoComplete="off"
            value={value.quartier}
            onChange={(e) => patch({ quartier: e.target.value })}
            placeholder="Quartier"
            className="h-11 bg-surface-2"
            onBlur={() => void saveIfNew(value, true)}
          />
          <PlaceChips
            label="Quartiers proposés"
            names={matchCommune(value.commune, communes)?.quartiers ?? []}
            text={value.quartier}
            onPick={(quartier) => patch({ quartier })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="addr-repere-c">Point de repère</Label>
          <Input
            id="addr-repere-c"
            // Seul le repère : afficher l'avenue ici empêchait de vider le champ.
            value={value.parcelle}
            onChange={(e) => patch({ parcelle: e.target.value })}
            placeholder="Église, arrêt, n° parcelle…"
            maxLength={40}
            className="h-11 bg-surface-2"
          />
        </div>
      </div>
    );
  }

  const locator = enableMap ? (
    <div className="space-y-2">
      <div className={roomy ? "grid grid-cols-2 gap-2" : "flex flex-wrap gap-2"}>
        <Button
          type="button"
          size="sm"
          variant={roomy ? "outline" : "secondary"}
          className={cn(
            "gap-1.5",
            roomy && "h-11 rounded-xl border-primary text-sm font-bold text-primary hover:text-primary dark:border-primary",
          )}
          disabled={locating}
          onClick={captureGps}
        >
          {locating ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Crosshair className="size-3.5" />
          )}
          {locating ? "GPS…" : roomy ? "Ma position" : "Ma position précise"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn("gap-1.5", roomy && "h-11 rounded-xl text-sm font-bold")}
          onClick={() => setShowMap((s) => !s)}
        >
          <MapPinned className="size-3.5" />
          {showMap ? "Masquer carte" : roomy ? "Carte" : "Choisir sur la carte"}
        </Button>
      </div>
      {value.accuracyM != null && (
        <p className="text-[10px] text-trust">
          Précision GPS ~{Math.round(value.accuracyM)} m
        </p>
      )}
      {showMap && (
        <div className="relative">
          <AddressMapPicker
            latitude={mapLat}
            longitude={mapLng}
            onChange={(lat, lng) => {
              void (async () => {
                setLocating(true);
                try {
                  await applyCoords(lat, lng);
                } finally {
                  setLocating(false);
                }
              })();
            }}
          />
          {locating && (
            <div className="absolute inset-0 grid place-items-center rounded-2xl bg-background/50">
              <Loader2 className="size-6 animate-spin text-primary" />
            </div>
          )}
        </div>
      )}
      {roomy ? null : (
        <p className="text-[10px] text-muted-foreground">
          GPS charge la ville, commune, quartier et avenue depuis le
          catalogue. Vous pouvez corriger ou ajouter un nom manquant — il
          est alors enregistré pour les prochaines fois.
        </p>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-3">
      {roomy ? locator : null}
      <div className="space-y-2">
        <Label htmlFor="addr-city">
          Ville <span className="text-destructive">*</span>
        </Label>
        <CitySelect id="addr-city" cityId={value.cityId} cityName={value.city} onChange={pickCity} disabled={cityLocked} />
      </div>

      {roomy ? null : locator}

      <div className="space-y-2">
        <Label htmlFor="addr-commune">Commune</Label>
        <Input
          id="addr-commune"
          list="addr-commune-list"
          value={value.commune}
          onChange={(e) => {
            const commune = e.target.value;
            const known = communes.some((c) => c.name === commune);
            patch(
              known && commune !== value.commune
                ? { commune, quartier: "", avenue: "" }
                : { commune },
            );
          }}
          placeholder="Liste ou saisie libre"
          className="bg-surface-2"
          onBlur={() => void saveIfNew(value, true)}
        />
        <datalist id="addr-commune-list">
          {communesForSelect.map((c) => (
            <option key={c.name} value={c.name} />
          ))}
        </datalist>
        {roomy ? (
          <PlaceChips
            label="Communes proposées"
            names={communes.map((c) => c.name)}
            text={value.commune}
            onPick={(commune) => patch({ commune, quartier: "", avenue: "" })}
          />
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="addr-quartier">Quartier</Label>
        <Input
          id="addr-quartier"
          list="addr-quartier-list"
          value={value.quartier}
          onChange={(e) => patch({ quartier: e.target.value })}
          placeholder="Liste ou saisie libre"
          className="bg-surface-2"
          onBlur={() => void saveIfNew(value, true)}
        />
        <datalist id="addr-quartier-list">
          {(selected?.quartiers ?? []).map((q) => (
            <option key={q} value={q} />
          ))}
        </datalist>
        {roomy ? (
          <PlaceChips
            label="Quartiers proposés"
            names={matchCommune(value.commune, communes)?.quartiers ?? []}
            text={value.quartier}
            onPick={(quartier) => patch({ quartier })}
          />
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor="addr-avenue">Avenue</Label>
        <Input
          id="addr-avenue"
          list="addr-avenue-list"
          value={value.avenue}
          onChange={(e) => patch({ avenue: e.target.value })}
          placeholder="Liste ou saisie libre"
          className="bg-surface-2"
          onBlur={() => void saveIfNew(value, true)}
        />
        <datalist id="addr-avenue-list">
          {(selected?.avenues ?? []).map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </div>

      <div className="space-y-2">
        <Label htmlFor="addr-parcelle">N° parcelle / numéro</Label>
        <Input
          id="addr-parcelle"
          value={value.parcelle}
          onChange={(e) => patch({ parcelle: e.target.value })}
          placeholder="GPS ou saisie manuelle, ex. 45"
          className="bg-surface-2"
        />
      </div>

      {showPreview && (
        <p className="rounded-lg bg-black/30 px-3 py-2 text-[11px] text-muted-foreground">
          {preview}
          {value.lat != null && value.lng != null && (
            <span className="mt-1 block text-[10px] text-primary">
              GPS {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
