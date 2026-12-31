"use client";

/** Formulaires et confirmations de l'espace partenaire. */
import { useChanged } from "@/components/back-nav-context";
import { PhoneField } from "@/components/phone-field";
import {
  CoverageByCity,
  FormSection,
  PlaceFields,
  placeDraft,
  placeInput,
  placeProblem,
  VehiclePicker,
  ZonesByCity,
  zonesAt,
} from "@/components/shop-users/form-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { MAX_WEIGHT_GRAMS, VEHICLE_LABEL } from "@/lib/delivery/vehicle";
import { MAX_COVERAGE } from "@/lib/people/coverage";
import { isValidContactPhone } from "@/lib/phone";
import type {
  CourierDetail,
  CourierInput,
  PartnerDetail,
  PartnerInfoInput,
  Place,
  Zone,
} from "@/lib/shop-users-client";
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";

const BUTTON = "h-12 flex-1 rounded-xl px-3 text-sm font-extrabold whitespace-normal";

function Actions({
  submitLabel,
  destructive,
  busy,
}: {
  submitLabel: string;
  destructive?: boolean;
  busy: boolean;
}) {
  return (
    <div className="flex gap-2.5">
      {/* Même fermeture que la croix : elle demande avant de perdre une saisie. */}
      <SheetClose disabled={busy} render={<Button type="button" variant="outline" className={BUTTON} />}>
        Annuler
      </SheetClose>
      <Button
        type="submit"
        variant={destructive ? "destructive" : "default"}
        disabled={busy}
        aria-busy={busy || undefined}
        className={BUTTON}
      >
        {busy ? <Loader2 aria-label="En cours" className="size-5 animate-spin" /> : submitLabel}
      </Button>
    </div>
  );
}

/** Feuille de formulaire : titre et croix, une aide, les champs, un seul bouton. Ne se ferme pas pendant l'envoi. */
export function FormSheet({
  title,
  message,
  submitLabel,
  busy,
  canSubmit = true,
  dirty,
  problem,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  message?: string;
  submitLabel: string;
  busy: boolean;
  canSubmit?: boolean;
  /** Saisie commencée, choix compris ; absent : lu dans les champs. */
  dirty?: boolean;
  /** Ce qui empêche d'enregistrer, affiché au-dessus du bouton. */
  problem?: string | null;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy && canSubmit) onSubmit();
  }
  return (
    <Sheet open dirty={dirty} busy={busy} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="max-h-[88dvh] gap-0 rounded-t-[22px] p-0">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
          <div className="flex flex-col gap-1 px-4 pt-4 pb-3">
            <SheetTitle className="pr-10 text-lg leading-6 font-black">{title}</SheetTitle>
            {message ? <SheetDescription className="text-xs leading-[17px]">{message}</SheetDescription> : null}
          </div>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-4 pt-1 pb-4">{children}</div>
          <div className="flex flex-col gap-2.5 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {problem ? (
              <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
                {problem}
              </p>
            ) : null}
            <Button
              type="submit"
              disabled={busy || !canSubmit}
              aria-busy={busy || undefined}
              className="h-12 w-full rounded-full text-base font-black"
            >
              {busy ? <Loader2 aria-label="En cours" className="size-5 animate-spin" /> : submitLabel}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Field({
  label,
  required = false,
  value,
  onChange,
  multiline,
  type = "text",
  inputMode,
  placeholder,
  maxLength,
}: {
  label: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  type?: "text" | "email";
  inputMode?: "decimal";
  placeholder?: string;
  maxLength: number;
}) {
  const id = useId();
  // Données d'une autre personne : pas de remplissage automatique.
  const props = { id, value, placeholder, maxLength, autoComplete: "off" };
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {multiline ? (
        <Textarea
          {...props}
          rows={3}
          onChange={(event) => onChange(event.target.value)}
          className="rounded-xl text-base"
        />
      ) : (
        <Input
          {...props}
          type={type}
          inputMode={inputMode}
          aria-required={required || undefined}
          onChange={(event) => onChange(event.target.value)}
          className="h-11 rounded-xl text-base"
        />
      )}
    </div>
  );
}

const orNull = (value: string) => value.trim() || null;

/** Un ancien numéro laissé tel quel n'empêche pas d'enregistrer le reste. */
const phoneOk = (value: string, before?: string | null) =>
  value === (before ?? "") || isValidContactPhone(value);

type CourierStart = Pick<CourierDetail, "phone"> & Partial<CourierDetail>;

/** Infos d'un livreur (ajout ou modification). */
export function CourierForm({
  title,
  submitLabel,
  initial,
  zones,
  city,
  busy,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  submitLabel: string;
  /** Absent : nouveau livreur. */
  initial?: CourierStart;
  zones: Zone[];
  /** Ville proposée à un nouveau livreur : celle de sa société. */
  city?: Place["city"];
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: CourierInput) => void;
  /** Rattachement, choisi par l'équipe Kuetu Shop. */
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(() => ({
    firstName: initial?.firstName ?? "",
    lastName: initial?.lastName ?? "",
    postnom: initial?.postnom ?? "",
    phone: initial?.phone ?? "",
    email: initial?.email ?? "",
    place: placeDraft(initial?.place, city),
    zoneIds: initial?.zones?.map((zone) => zone.id) ?? [],
    /** Zones choisies à la main : l'adresse n'y touche plus. */
    zonesPicked: Boolean(initial?.zones?.length),
    vehicleTypes: initial?.vehicleTypes ?? [],
    maxWeightKg: initial?.maxWeightGrams ? String(initial.maxWeightGrams / 1000).replace(".", ",") : "",
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const dirty = useChanged(draft, "");
  const id = useId();
  const patch = (next: Partial<typeof draft>) => {
    setProblem(null);
    setDraft((prev) => ({ ...prev, ...next }));
  };
  const set = (key: "firstName" | "lastName" | "postnom" | "phone" | "email" | "maxWeightKg") => (value: string) =>
    patch({ [key]: value });
  // La réponse du GPS arrive plus tard : des zones choisies à la main entre-temps restent.
  const setPlace = (place: typeof draft.place) => {
    setProblem(null);
    setDraft((prev) => ({ ...prev, place, zoneIds: prev.zonesPicked ? prev.zoneIds : zonesAt(zones, place) }));
  };
  // Ancienne adresse en texte libre : gardée tant qu'une adresse détaillée ne la remplace pas.
  const freeAddress = initial?.place?.commune ? null : (initial?.address ?? null);

  function submit() {
    const maxWeightGrams = Math.round(Number(draft.maxWeightKg.replace(",", ".")) * 1000) || null;
    const missing = !draft.firstName.trim()
      ? "Indiquez le prénom."
      : !draft.lastName.trim()
        ? "Indiquez le nom."
        : !draft.phone
          ? "Indiquez le téléphone."
          : !phoneOk(draft.phone, initial?.phone)
            ? "Numéro de téléphone incomplet."
            : (placeProblem(draft.place, !freeAddress) ??
              (draft.maxWeightKg && (!maxWeightGrams || maxWeightGrams < 100 || maxWeightGrams > MAX_WEIGHT_GRAMS)
                ? "Charge maximale : un poids en kilos, par exemple 25."
                : null));
    setProblem(missing);
    if (missing) return;
    onSubmit({
      firstName: draft.firstName.trim(),
      lastName: draft.lastName.trim(),
      postnom: orNull(draft.postnom),
      phone: draft.phone,
      email: orNull(draft.email),
      ...placeInput(draft.place, Boolean(freeAddress)),
      zoneIds: draft.zoneIds,
      vehicleTypes: draft.vehicleTypes,
      maxWeightGrams,
    });
  }

  return (
    <FormSheet
      title={title}
      message={
        initial
          ? "Le numéro est aussi l’identifiant de connexion du livreur."
          : "Un compte Kuetu Shop est créé avec ce numéro ; son mot de passe provisoire s’affiche ensuite."
      }
      submitLabel={submitLabel}
      busy={busy}
      dirty={dirty}
      problem={problem}
      onClose={onClose}
      onSubmit={submit}
    >
      <FormSection title="Identité et contact">
        <div className="grid gap-3 min-[360px]:grid-cols-2">
          <Field label="Prénom" required value={draft.firstName} onChange={set("firstName")} maxLength={80} />
          <Field label="Nom" required value={draft.lastName} onChange={set("lastName")} maxLength={80} />
        </div>
        <Field label="Postnom" value={draft.postnom} onChange={set("postnom")} maxLength={80} />
        <PhoneField
          id={`${id}-phone`}
          label="Téléphone"
          value={draft.phone}
          onChange={set("phone")}
          autoComplete="off"
        />
        <Field label="E-mail" type="email" value={draft.email} onChange={set("email")} maxLength={160} />
      </FormSection>

      <FormSection
        title="Adresse de base"
        hint="D’où part le livreur. « Ma position » relève l’endroit où vous êtes ; ailleurs, utilisez la carte ou écrivez l’adresse."
      >
        <PlaceFields
          value={draft.place}
          freeAddress={freeAddress}
          onChange={setPlace}
        />
      </FormSection>

      <FormSection
        title="Moyens de transport"
        hint={
          draft.vehicleTypes.length > 1
            ? `Moyen principal : ${VEHICLE_LABEL[draft.vehicleTypes[0]!]}, le premier choisi.`
            : "Un ou plusieurs. Le premier choisi est le principal."
        }
      >
        <VehiclePicker value={draft.vehicleTypes} onChange={(vehicleTypes) => patch({ vehicleTypes })} />
        <Field
          label="Charge maximale (kg)"
          value={draft.maxWeightKg}
          onChange={set("maxWeightKg")}
          inputMode="decimal"
          placeholder="Ex. 25"
          maxLength={8}
        />
      </FormSection>

      {zones.length > 0 ? (
        <FormSection
          title="Zones de livraison"
          hint={
            draft.zoneIds.length === 0
              ? "Une ou plusieurs, dans une ou plusieurs villes. La commune de l’adresse est cochée toute seule."
              : `Zone principale : ${zones.find((zone) => zone.id === draft.zoneIds[0])?.commune ?? "—"}. Touchez-en d’autres pour les ajouter.`
          }
        >
          <ZonesByCity
            zones={zones}
            homeCityId={draft.place.cityId}
            value={draft.zoneIds}
            onChange={(update) => {
              setProblem(null);
              setDraft((prev) => ({ ...prev, zoneIds: update(prev.zoneIds), zonesPicked: true }));
            }}
          />
        </FormSection>
      ) : null}
      {children}
    </FormSheet>
  );
}

/** Infos du partenaire. `legal` : champs légaux (équipe Kuetu Shop). */
export function PartnerForm({
  partner,
  legal,
  busy,
  onClose,
  onSubmit,
}: {
  /** Absent : nouveau partenaire. */
  partner?: PartnerDetail;
  legal: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: PartnerInfoInput & { managerPhone?: string }) => void;
}) {
  const [draft, setDraft] = useState(() => ({
    legalName: partner?.name ?? "",
    rccm: partner?.rccm ?? "",
    idnat: partner?.idnat ?? "",
    contactName: partner?.contactName ?? "",
    phone: partner?.phone ?? "",
    email: partner?.email ?? "",
    place: placeDraft(partner?.place),
    vehicleTypes: partner?.vehicleTypes ?? [],
    coverage: partner?.coverage ?? "",
    managerPhone: "",
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const dirty = useChanged(draft, "");
  const id = useId();
  const patch = (next: Partial<typeof draft>) => {
    setProblem(null);
    setDraft((prev) => ({ ...prev, ...next }));
  };
  const set = (key: Exclude<keyof typeof draft, "place" | "vehicleTypes">) => (value: string) =>
    patch({ [key]: value });
  const freeAddress = partner?.place?.commune || partner?.place?.city ? null : (partner?.address ?? null);

  function submit() {
    const missing =
      legal && draft.legalName.trim().length < 2
        ? "Indiquez le nom légal."
        : draft.phone && !phoneOk(draft.phone, partner?.phone)
          ? "Numéro de téléphone incomplet."
          : (placeProblem(draft.place, false) ??
            (draft.coverage.length > MAX_COVERAGE
              ? "Zone de couverture trop longue : choisissez « Toute la ville » à la place des communes."
              : phoneOk(draft.managerPhone)
                ? null
                : "Numéro du compte responsable incomplet."));
    setProblem(missing);
    if (missing) return;
    onSubmit({
      ...(legal
        ? { legalName: draft.legalName.trim(), rccm: orNull(draft.rccm), idnat: orNull(draft.idnat) }
        : {}),
      contactName: orNull(draft.contactName),
      phone: orNull(draft.phone),
      email: orNull(draft.email),
      ...placeInput(draft.place, Boolean(freeAddress)),
      vehicleTypes: draft.vehicleTypes,
      coverage: orNull(draft.coverage),
      ...(draft.managerPhone ? { managerPhone: draft.managerPhone } : {}),
    });
  }

  return (
    <FormSheet
      title={partner ? "Modifier les informations" : "Nouveau partenaire"}
      message={
        legal
          ? undefined
          : "Le nom légal et les numéros d’enregistrement se modifient par l’équipe Kuetu Shop."
      }
      submitLabel={partner ? "Enregistrer" : "Créer"}
      busy={busy}
      dirty={dirty}
      problem={problem}
      onClose={onClose}
      onSubmit={submit}
    >
      {legal ? (
        <FormSection title="Société">
          <Field label="Nom légal" required value={draft.legalName} onChange={set("legalName")} maxLength={160} />
          <div className="grid gap-3 min-[360px]:grid-cols-2">
            <Field label="RCCM" value={draft.rccm} onChange={set("rccm")} maxLength={80} />
            <Field label="ID national" value={draft.idnat} onChange={set("idnat")} maxLength={80} />
          </div>
        </FormSection>
      ) : null}

      <FormSection title="Contact">
        <Field label="Responsable" value={draft.contactName} onChange={set("contactName")} maxLength={120} />
        <PhoneField
          id={`${id}-phone`}
          label="Téléphone"
          required={false}
          value={draft.phone}
          onChange={set("phone")}
          autoComplete="off"
        />
        <Field label="E-mail" type="email" value={draft.email} onChange={set("email")} maxLength={160} />
      </FormSection>

      <FormSection
        title="Adresse"
        hint="« Ma position » relève l’endroit où vous êtes ; ailleurs, utilisez la carte ou écrivez l’adresse."
      >
        <PlaceFields value={draft.place} freeAddress={freeAddress} onChange={(place) => patch({ place })} />
      </FormSection>

      <FormSection title="Moyens de transport" hint="Un ou plusieurs : ce que la société utilise pour livrer.">
        <VehiclePicker value={draft.vehicleTypes} onChange={(vehicleTypes) => patch({ vehicleTypes })} />
      </FormSection>

      <FormSection
        title="Zone de couverture"
        hint="Villes et communes où la société livre, dans un ou plusieurs pays."
      >
        <CoverageByCity
          homeCityId={draft.place.cityId}
          text={draft.coverage}
          onChange={(update) => {
            setProblem(null);
            setDraft((prev) => ({ ...prev, coverage: update(prev.coverage) }));
          }}
        />
        <Field
          label="Récapitulatif, à compléter si besoin"
          value={draft.coverage}
          onChange={set("coverage")}
          placeholder="Ex. Gombe, Limete, Kampemba (Lubumbashi)"
          multiline
          maxLength={MAX_COVERAGE}
        />
      </FormSection>

      {partner ? null : (
        <FormSection
          title="Accès à l’espace partenaire"
          hint="Facultatif. Le responsable doit déjà avoir un compte Kuetu Shop avec ce numéro."
        >
          <PhoneField
            id={`${id}-manager`}
            label="Numéro du compte responsable"
            required={false}
            value={draft.managerPhone}
            onChange={set("managerPhone")}
            autoComplete="off"
          />
        </FormSection>
      )}
    </FormSheet>
  );
}

/** Numéro de compte Kuetu Shop d'un nouveau responsable. */
export function ManagerForm({
  busy,
  onClose,
  onSubmit,
}: {
  busy: boolean;
  onClose: () => void;
  onSubmit: (phone: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const id = useId();
  return (
    <FormSheet
      title="Ajouter un responsable"
      message="La personne doit avoir un compte Kuetu Shop avec ce numéro. Elle pourra gérer les livreurs du partenaire."
      submitLabel="Ajouter"
      busy={busy}
      canSubmit={isValidContactPhone(phone)}
      onClose={onClose}
      onSubmit={() => onSubmit(phone)}
    >
      <PhoneField id={id} label="Téléphone du compte" value={phone} onChange={setPhone} autoComplete="off" />
    </FormSheet>
  );
}

export type Confirmation = {
  title: string;
  message: string;
  label: string;
  destructive?: boolean;
  /** Demande un motif facultatif, transmis à `run`. */
  askReason?: boolean;
  /** Fait l'action et renvoie le message de réussite. */
  run: (reason: string) => Promise<string>;
};

/** Confirmation d'une action ; reste ouverte si le serveur refuse. */
export function ConfirmSheet({
  action,
  busy,
  onClose,
  onConfirm,
}: {
  action: Confirmation;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showCloseButton={false} className="rounded-2xl">
        <form
          data-no-guard
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) onConfirm(reason);
          }}
          className="flex flex-col gap-3"
        >
          <DialogTitle className="text-lg leading-6 font-extrabold">{action.title}</DialogTitle>
          <DialogDescription className="text-[13px] leading-[19px]">{action.message}</DialogDescription>
          {action.askReason ? (
            <Field
              label="Motif (facultatif)"
              value={reason}
              onChange={setReason}
              multiline
              maxLength={240}
            />
          ) : null}
          <Actions
            submitLabel={action.label}
            destructive={action.destructive}
            busy={busy}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
