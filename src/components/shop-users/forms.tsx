"use client";

/** Formulaires et confirmations de l'espace partenaire. */
import { MAX_WEIGHT_GRAMS, VEHICLE_LABEL, VEHICLE_TYPES, type VehicleType } from "@/lib/delivery/vehicle";
import { PhoneField } from "@/components/phone-field";
import { Chips } from "@/components/shop-users/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { isValidContactPhone } from "@/lib/phone";
import type { CourierInput, PartnerDetail, PartnerInfoInput } from "@/lib/shop-users-client";
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";

const BUTTON = "h-12 flex-1 rounded-xl px-3 text-sm font-extrabold whitespace-normal";

function Actions({
  submitLabel,
  destructive,
  busy,
  canSubmit = true,
  onClose,
}: {
  submitLabel: string;
  destructive?: boolean;
  busy: boolean;
  canSubmit?: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex gap-2.5">
      <Button type="button" variant="outline" disabled={busy} onClick={onClose} className={BUTTON}>
        Annuler
      </Button>
      <Button
        type="submit"
        variant={destructive ? "destructive" : "default"}
        disabled={busy || !canSubmit}
        aria-busy={busy || undefined}
        className={BUTTON}
      >
        {busy ? <Loader2 aria-label="En cours" className="size-5 animate-spin" /> : submitLabel}
      </Button>
    </div>
  );
}

/** Feuille de formulaire ; ne se ferme pas pendant l'envoi. */
export function FormSheet({
  title,
  message,
  submitLabel,
  busy,
  canSubmit,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  message?: string;
  submitLabel: string;
  busy: boolean;
  canSubmit: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy && canSubmit) onSubmit();
  }
  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent side="bottom" className="max-h-[88dvh] gap-0 rounded-t-[22px] p-0">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
          <SheetTitle className="pt-4 pr-14 pb-3 pl-4 text-lg leading-6 font-extrabold">
            {title}
          </SheetTitle>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
            {message ? (
              <SheetDescription className="text-[13px] leading-[19px]">{message}</SheetDescription>
            ) : null}
            {children}
          </div>
          <div className="border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Actions {...{ submitLabel, busy, canSubmit, onClose }} />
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
  placeholder,
  maxLength,
}: {
  label: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  type?: "text" | "email";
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

/** Infos d'un livreur (ajout ou modification). */
export function CourierForm({
  title,
  submitLabel,
  initial,
  zones,
  busy,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  initial?: Partial<Record<keyof CourierInput, string | null>>;
  zones: { id: string; commune: string }[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: CourierInput) => void;
}) {
  const [draft, setDraft] = useState(() => ({
    firstName: initial?.firstName ?? "",
    lastName: initial?.lastName ?? "",
    postnom: initial?.postnom ?? "",
    phone: initial?.phone ?? "",
    email: initial?.email ?? "",
    address: initial?.address ?? "",
    zoneId: initial?.zoneId ?? "",
    vehicleType: initial?.vehicleType ?? "",
    maxWeightKg: initial?.maxWeightGrams ? String(Number(initial.maxWeightGrams) / 1000) : "",
  }));
  const maxWeightGrams = Math.round(Number(draft.maxWeightKg.replace(",", ".")) * 1000) || null;
  const id = useId();
  const set = (key: keyof typeof draft) => (value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const valid =
    draft.firstName.trim().length > 0 &&
    draft.lastName.trim().length > 0 &&
    draft.phone.length > 0 &&
    phoneOk(draft.phone, initial?.phone) &&
    draft.address.trim().length >= 3 &&
    (!draft.maxWeightKg || (maxWeightGrams !== null && maxWeightGrams >= 100 && maxWeightGrams <= MAX_WEIGHT_GRAMS));

  return (
    <FormSheet
      title={title}
      message="Le numéro sert aussi à relier le compte ShipShop du livreur s’il en a un."
      submitLabel={submitLabel}
      busy={busy}
      canSubmit={valid}
      onClose={onClose}
      onSubmit={() =>
        onSubmit({
          firstName: draft.firstName.trim(),
          lastName: draft.lastName.trim(),
          postnom: orNull(draft.postnom),
          phone: draft.phone,
          email: orNull(draft.email),
          address: draft.address.trim(),
          zoneId: draft.zoneId || null,
          vehicleType: (draft.vehicleType || null) as VehicleType | null,
          maxWeightGrams,
        })
      }
    >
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
      <Field
        label="Adresse"
        required
        value={draft.address}
        onChange={set("address")}
        placeholder="Quartier, avenue"
        maxLength={240}
      />
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Véhicule</p>
        <Chips
          wrap
          label="Véhicule"
          options={[
            { key: "", label: "Non précisé" },
            ...VEHICLE_TYPES.map((type) => ({ key: type, label: VEHICLE_LABEL[type] })),
          ]}
          value={draft.vehicleType}
          onChange={set("vehicleType")}
        />
      </div>
      <Field label="Charge maximale (kg)" value={draft.maxWeightKg} onChange={set("maxWeightKg")} maxLength={8} />
      {zones.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">Zone de livraison</p>
          <Chips
            wrap
            label="Zone de livraison"
            options={[
              { key: "", label: "Aucune" },
              ...zones.map((zone) => ({ key: zone.id, label: zone.commune })),
            ]}
            value={draft.zoneId}
            onChange={set("zoneId")}
          />
        </div>
      ) : null}
    </FormSheet>
  );
}

/** Infos du partenaire. `legal` : champs légaux (équipe ShipShop). */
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
    address: partner?.address ?? "",
    coverage: partner?.coverage ?? "",
    managerPhone: "",
  }));
  const id = useId();
  const set = (key: keyof typeof draft) => (value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const valid =
    (!legal || draft.legalName.trim().length >= 2) &&
    (!draft.phone || phoneOk(draft.phone, partner?.phone)) &&
    phoneOk(draft.managerPhone);

  return (
    <FormSheet
      title={partner ? "Modifier les informations" : "Nouveau partenaire"}
      message={
        legal
          ? undefined
          : "Le nom légal et les numéros d’enregistrement se modifient par l’équipe ShipShop."
      }
      submitLabel={partner ? "Enregistrer" : "Créer"}
      busy={busy}
      canSubmit={valid}
      onClose={onClose}
      onSubmit={() =>
        onSubmit({
          ...(legal
            ? {
                legalName: draft.legalName.trim(),
                rccm: orNull(draft.rccm),
                idnat: orNull(draft.idnat),
              }
            : {}),
          contactName: orNull(draft.contactName),
          phone: orNull(draft.phone),
          email: orNull(draft.email),
          address: orNull(draft.address),
          coverage: orNull(draft.coverage),
          ...(draft.managerPhone ? { managerPhone: draft.managerPhone } : {}),
        })
      }
    >
      {legal ? (
        <>
          <Field label="Nom légal" required value={draft.legalName} onChange={set("legalName")} maxLength={160} />
          <div className="grid gap-3 min-[360px]:grid-cols-2">
            <Field label="RCCM" value={draft.rccm} onChange={set("rccm")} maxLength={80} />
            <Field label="ID national" value={draft.idnat} onChange={set("idnat")} maxLength={80} />
          </div>
        </>
      ) : null}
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
      <Field label="Adresse" value={draft.address} onChange={set("address")} maxLength={240} />
      <Field
        label="Zone de couverture"
        value={draft.coverage}
        onChange={set("coverage")}
        placeholder="Ex. Gombe, Limete, Ngaliema"
        multiline
        maxLength={500}
      />
      {partner ? null : (
        <PhoneField
          id={`${id}-manager`}
          label="Numéro du compte responsable (facultatif)"
          required={false}
          value={draft.managerPhone}
          onChange={set("managerPhone")}
          autoComplete="off"
        />
      )}
    </FormSheet>
  );
}

/** Numéro de compte ShipShop d'un nouveau responsable. */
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
      message="La personne doit avoir un compte ShipShop avec ce numéro. Elle pourra gérer les livreurs du partenaire."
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
            onClose={onClose}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
