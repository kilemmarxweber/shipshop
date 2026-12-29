"use client";

/** Parties communes aux formulaires « livreur » et « partenaire » : adresse, moyens de transport, zones. */
import { CitySelect, findCity, useCities, type CityOption } from "@/components/city-select";
import { KinshasaAddressForm, placeKey, type AddressState } from "@/components/kinshasa-address-form";
import { VEHICLE_LABEL, VEHICLE_TYPES, type VehicleType } from "@/lib/delivery/vehicle";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { getCurrentGeoCoords, reverseGeocode, type ReverseGeocodeResult } from "@/lib/browser-geolocation";
import { fetchJson } from "@/lib/fetch-json";
import {
  coverageCities,
  coversCity,
  coversCommune,
  toggleCity,
  toggleCommune,
  withoutCity,
} from "@/lib/people/coverage";
import type { Place, PlaceInput, Zone } from "@/lib/shop-users-client";
import { useResource } from "@/lib/use-resource";
import { cn } from "@/lib/utils";
import { Crosshair, Loader2, MapPin, MapPinCheck, Star, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
/** Pastilles à contour, comme les moyens d'une route de transport. */
const CHIP = cn("inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold", FOCUS);
const CHIP_ON = "border-primary bg-primary/10 text-primary";
const CHIP_OFF = "border-border text-muted-foreground hover:text-foreground";

/** Groupe de champs, avec son titre et ce qu'on y met. */
export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <header>
        <h3 className="text-[15px] leading-5 font-extrabold">{title}</h3>
        {hint ? <p className="mt-0.5 text-xs leading-[17px] text-muted-foreground">{hint}</p> : null}
      </header>
      {children}
    </section>
  );
}

// ─── Adresse ────────────────────────────────────────────────────────────────

export function placeDraft(place?: Place | null, city?: Place["city"]): AddressState {
  return {
    cityId: place?.city?.id ?? city?.id ?? null,
    city: place?.city?.name ?? city?.name ?? "",
    commune: place?.commune ?? "",
    quartier: place?.quartier ?? "",
    avenue: place?.avenue ?? "",
    parcelle: place?.parcelle ?? "",
    lat: place?.lat ?? null,
    lng: place?.lng ?? null,
  };
}

const typed = (at: AddressState) => [at.commune, at.quartier, at.avenue, at.parcelle].some((text) => text.trim());

/** Ce qui manque à l'adresse, ou null. `required` : la commune est obligatoire. */
export function placeProblem(at: AddressState, required: boolean) {
  if (!required && !typed(at)) return null;
  if (!at.cityId) return "Choisissez la ville.";
  return at.commune.trim() ? null : "Indiquez la commune.";
}

/** Adresse à envoyer. Rien de saisi à la place d'une ancienne adresse libre : elle reste. */
export function placeInput(at: AddressState, freeAddress: boolean): PlaceInput {
  const position = { lat: at.lat ?? null, lng: at.lng ?? null };
  if (freeAddress && !typed(at)) return position;
  return {
    cityId: at.cityId ?? null,
    commune: at.commune.trim() || null,
    quartier: at.quartier.trim() || null,
    avenue: at.avenue.trim() || null,
    parcelle: at.parcelle.trim() || null,
    ...position,
  };
}

/** GPS, carte ou saisie à la main ; `freeAddress` : ancienne adresse en texte libre. */
export function PlaceFields({
  value,
  onChange,
  freeAddress,
}: {
  value: AddressState;
  onChange: (next: AddressState) => void;
  freeAddress?: string | null;
}) {
  const located = value.lat != null && value.lng != null;
  return (
    <>
      {freeAddress ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] leading-[18px]">
          Adresse actuelle : {freeAddress}. Indiquez la commune pour la remplacer par une adresse détaillée.
        </p>
      ) : null}
      <KinshasaAddressForm roomy value={value} onChange={onChange} showPreview={false} />
      {located ? (
        <div className="flex items-center gap-2 rounded-lg bg-trust/12 py-1 pr-1 pl-3 text-[13px] font-semibold text-trust">
          <MapPinCheck aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">Position enregistrée</span>
          <button
            type="button"
            onClick={() => onChange({ ...value, lat: null, lng: null, accuracyM: null })}
            className={cn("inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-md px-2.5 font-bold", FOCUS)}
          >
            <X aria-hidden className="size-4" />
            Retirer
          </button>
        </div>
      ) : null}
    </>
  );
}

// ─── Moyens de transport ────────────────────────────────────────────────────

/** Un ou plusieurs moyens ; le premier choisi est le principal. */
export function VehiclePicker({
  value,
  onChange,
}: {
  value: VehicleType[];
  onChange: (next: VehicleType[]) => void;
}) {
  return (
    <div role="group" aria-label="Moyens de transport" className="flex flex-wrap gap-2">
      {VEHICLE_TYPES.map((type) => {
        const on = value.includes(type);
        return (
          <ChipButton
            key={type}
            on={on}
            onClick={() => onChange(on ? value.filter((other) => other !== type) : [...value, type])}
          >
            {VEHICLE_LABEL[type]}
          </ChipButton>
        );
      })}
    </div>
  );
}

// ─── Villes, zones et communes ──────────────────────────────────────────────

const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

/** Ce qui se règle dans une ville : son nom, son pays, puis `children`. */
export function CityGroup({
  cityId,
  name,
  note,
  onRemove,
  children,
}: {
  cityId: string;
  /** Nom connu avant que la liste des villes soit chargée. */
  name?: string;
  note?: string;
  /** Absent : la ville ne se retire pas. */
  onRemove?: () => void;
  children: ReactNode;
}) {
  const { cities, countries } = useCities();
  const city = findCity(cities, cityId);
  const title = city?.name ?? name ?? "Ville";
  const country = countries.find((row) => row.iso2 === city?.countryIso)?.name;
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border p-3">
      <div className="flex min-h-8 items-center gap-2">
        <MapPin aria-hidden className="size-4 shrink-0 text-primary" />
        <p className="min-w-0 flex-1 text-sm leading-5">
          <span className="font-extrabold">{title}</span>
          <span className="text-xs text-muted-foreground">{[country, note].filter(Boolean).map((text) => ` · ${text}`)}</span>
        </p>
        {onRemove ? (
          <button
            type="button"
            aria-label={`Retirer ${title}`}
            onClick={onRemove}
            className={cn(
              "-my-1 -mr-1 grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:text-foreground",
              FOCUS,
            )}
          >
            <X aria-hidden className="size-4" />
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Ajoute une ville, choisie pays par pays. `only` : les seules villes possibles. */
export function AddCity({
  id,
  only,
  first,
  onAdd,
}: {
  id?: string;
  only?: string[];
  first: boolean;
  onAdd: (city: CityOption) => void;
}) {
  const label = first ? "Choisir une ville" : "Ajouter une ville";
  return <CitySelect id={id} aria-label={label} placeholder={label} only={only} onChange={onAdd} className="rounded-xl" />;
}

type Found = { text: string; failed?: boolean };

/** Ville ajoutée à la main, ou par « Ma position » : `onFound` coche la commune et dit ce qui est fait. */
function PickCity({
  first,
  onAdd,
  onFound,
}: {
  first: boolean;
  onAdd: (cityId: string) => void;
  onFound: (city: CityOption, commune: string) => string;
}) {
  const { cities } = useCities();
  const id = useId();
  const [locating, setLocating] = useState(false);
  const [found, setFound] = useState<Found | null>(null);

  function read(geo: ReverseGeocodeResult | null): Found {
    if (!geo) return { text: "Adresse introuvable ici. Choisissez la ville à la main.", failed: true };
    const city = findCity(cities, geo.cityId);
    if (!city) {
      return { text: `${geo.city || "Cette ville"} n’est pas encore proposée. Choisissez une ville à la main.`, failed: true };
    }
    onAdd(city.id);
    return { text: onFound(city, geo.commune.trim()) };
  }

  async function locate() {
    setLocating(true);
    setFound(null);
    try {
      const here = await getCurrentGeoCoords();
      setFound(read(await reverseGeocode(here.latitude, here.longitude).catch(() => null)));
    } catch {
      setFound({ text: "Position introuvable. Autorisez la localisation, puis réessayez.", failed: true });
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Ville</Label>
      <AddCity
        id={id}
        first={first}
        onAdd={(city) => {
          setFound(null);
          onAdd(city.id);
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={locating}
        aria-label="Ajouter la ville et la commune où je suis"
        onClick={() => void locate()}
        className="h-11 gap-1.5 rounded-xl border-primary text-sm font-bold text-primary hover:text-primary dark:border-primary"
      >
        {locating ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Crosshair aria-hidden className="size-4" />}
        {locating ? "GPS…" : "Ma position"}
      </Button>
      {found ? (
        <p
          role={found.failed ? "alert" : "status"}
          className={cn("text-[13px] leading-[18px]", found.failed ? "text-destructive" : "text-muted-foreground")}
        >
          {found.text}
        </p>
      ) : null}
    </div>
  );
}

function ChipButton({
  on,
  main,
  label,
  onClick,
  children,
}: {
  on: boolean;
  main?: boolean;
  label?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}>
      {on && main ? <Star aria-hidden className="size-3.5 fill-current" /> : null}
      {children}
    </button>
  );
}

const CHIPS = "flex max-h-56 flex-wrap gap-2 overflow-y-auto";

/** Zone de la commune de l'adresse : proposée tant qu'on n'a pas choisi à la main. */
export function zonesAt(zones: Zone[], at: AddressState) {
  const commune = placeKey(at.commune);
  if (!commune || !at.cityId) return [];
  return zones.filter((zone) => zone.cityId === at.cityId && placeKey(zone.commune) === commune).map((zone) => zone.id);
}

/**
 * Zones d'un livreur, rangées par ville : celle de son adresse, puis celles
 * qu'on ajoute, de tous les pays. La première zone choisie est la principale.
 */
export function ZonesByCity({
  zones,
  homeCityId,
  value,
  onChange,
}: {
  zones: Zone[];
  homeCityId: string | null | undefined;
  value: string[];
  /** Reçoit une mise à jour : la réponse du GPS arrive après d'autres choix. */
  onChange: (update: (zoneIds: string[]) => string[]) => void;
}) {
  const [added, setAdded] = useState<string[]>([]);
  const cityOf = (zoneId: string) => zones.find((zone) => zone.id === zoneId)?.cityId;
  const cityIds = unique([homeCityId, ...value.map(cityOf), ...added]);
  return (
    <>
      <PickCity
        first={cityIds.length === 0}
        onAdd={(id) => setAdded((ids) => unique([...ids, id]))}
        onFound={(city, commune) => {
          const here = zones.filter((zone) => zone.cityId === city.id);
          const zone = here.find((row) => placeKey(row.commune) === placeKey(commune));
          if (!zone) return `${city.name} : ville ajoutée.${here.length > 0 ? " Cochez les zones à la main." : ""}`;
          onChange((ids) => unique([...ids, zone.id]));
          return `${zone.commune}, ${city.name} : zone cochée.`;
        }}
      />
      {cityIds.map((cityId) => {
        const here = zones.filter((zone) => zone.cityId === cityId);
        const count = here.filter((zone) => value.includes(zone.id)).length;
        return (
          <CityGroup
            key={cityId}
            cityId={cityId}
            note={count > 0 ? `${count} zone${count > 1 ? "s" : ""}` : undefined}
            onRemove={
              cityId === homeCityId
                ? undefined
                : () => {
                    setAdded((ids) => ids.filter((id) => id !== cityId));
                    if (count > 0) onChange((ids) => ids.filter((id) => cityOf(id) !== cityId));
                  }
            }
          >
            {here.length === 0 ? (
              <p className="text-xs leading-[17px] text-muted-foreground">
                Aucune zone de livraison n’est encore ouverte dans cette ville.
              </p>
            ) : (
              <div role="group" aria-label="Zones de livraison" className={CHIPS}>
                {here.map((zone) => {
                  const main = value[0] === zone.id;
                  const on = value.includes(zone.id);
                  return (
                    <ChipButton
                      key={zone.id}
                      on={on}
                      main={main}
                      label={main ? `${zone.commune}, zone principale` : zone.commune}
                      onClick={() =>
                        onChange((ids) => (ids.includes(zone.id) ? ids.filter((id) => id !== zone.id) : [...ids, zone.id]))
                      }
                    >
                      {zone.commune}
                    </ChipButton>
                  );
                })}
              </div>
            )}
          </CityGroup>
        );
      })}
    </>
  );
}

/** Communes ou villes entières couvertes par un partenaire, dans un ou plusieurs pays. */
export function CoverageByCity({
  homeCityId,
  text,
  onChange,
}: {
  homeCityId: string | null | undefined;
  text: string;
  /** Reçoit une mise à jour : la réponse du GPS arrive après d'autres choix. */
  onChange: (update: (text: string) => string) => void;
}) {
  const { cities } = useCities();
  const [added, setAdded] = useState<string[]>([]);
  const written = coverageCities(text).map((name) => findCity(cities, null, name)?.id);
  const shown = unique([homeCityId, ...written, ...added]).flatMap((id) => findCity(cities, id) ?? []);
  return (
    <>
      <PickCity
        first={shown.length === 0}
        onAdd={(id) => setAdded((ids) => unique([...ids, id]))}
        onFound={(city, commune) => {
          if (!commune) return `${city.name} : ville ajoutée. Cochez les communes à la main.`;
          const home = city.id === homeCityId;
          onChange((now) =>
            coversCity(now, city.name) || coversCommune(now, commune, city.name, home)
              ? now
              : toggleCommune(now, commune, city.name, home),
          );
          return `${commune}, ${city.name} : commune cochée.`;
        }}
      />
      {shown.map((city) => (
        <CoverageCity
          key={city.id}
          city={city}
          home={city.id === homeCityId}
          text={text}
          onChange={onChange}
          onRemove={() => {
            setAdded((ids) => ids.filter((id) => id !== city.id));
            onChange((now) => withoutCity(now, city.name));
          }}
        />
      ))}
    </>
  );
}

function CoverageCity({
  city,
  home,
  text,
  onChange,
  onRemove,
}: {
  city: CityOption;
  home: boolean;
  text: string;
  onChange: (update: (text: string) => string) => void;
  onRemove: () => void;
}) {
  const { data } = useResource(`communes:${city.id}`, async () => {
    const res = await fetchJson<{ communes?: { name: string }[] }>(`/api/geo/cities/${encodeURIComponent(city.id)}`);
    return (res.data?.communes ?? []).map((commune) => commune.name);
  });
  const communes = data ?? [];
  const whole = coversCity(text, city.name);
  const count = communes.filter((name) => coversCommune(text, name, city.name, home)).length;
  return (
    <CityGroup
      cityId={city.id}
      note={whole ? "toute la ville" : count > 0 ? `${count} commune${count > 1 ? "s" : ""}` : undefined}
      onRemove={home ? undefined : onRemove}
    >
      <div role="group" aria-label="Communes couvertes" className={CHIPS}>
        <ChipButton
          on={whole}
          label={`Toute la ville de ${city.name}`}
          onClick={() => onChange((now) => toggleCity(now, city.name, communes, home))}
        >
          Toute la ville
        </ChipButton>
        {communes.map((name) => (
          <ChipButton
            key={name}
            on={coversCommune(text, name, city.name, home)}
            onClick={() => onChange((now) => toggleCommune(now, name, city.name, home))}
          >
            {name}
          </ChipButton>
        ))}
      </div>
    </CityGroup>
  );
}
