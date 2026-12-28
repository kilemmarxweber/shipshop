"use client";

import { useState } from "react";
import { KinshasaAddressForm, type AddressState } from "@/components/kinshasa-address-form";
import { PhoneField } from "@/components/phone-field";
import { isValidContactPhone } from "@/lib/phone";
import { Shell, useSubmit, type DialogProps } from "./dialogs";
import { controlClass, Field, type Company, type DestinationPartner } from "./shared";

/** Ce que le partenaire peut faire dans sa ville, ou ce qui lui manque. */
export function PartnerState({ partner }: { partner: DestinationPartner }) {
  const { companyActive, isActive, members, zones, couriers } = partner;
  const problem = !companyActive
    ? "Société suspendue : elle ne reçoit plus de colis"
    : !isActive
      ? "Désactivé"
      : members === 0
        ? "Aucun responsable : personne ne peut confirmer la réception des colis"
        : null;
  const missing = [zones === 0 ? "aucune zone de livraison dans la ville" : null, couriers === 0 ? "aucun livreur" : null]
    .filter(Boolean)
    .join(", ");
  if (problem) return <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{problem}</p>;
  return (
    <p className="text-[11px] text-muted-foreground">
      {missing ? `Retrait sur place seulement : ${missing}` : "Retrait sur place et livraison à domicile"}
    </p>
  );
}

/** « -11.66, 27.48 », tel que copié depuis une carte. */
function parsePosition(text: string) {
  if (!text.trim()) return { lat: null, lng: null };
  const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  return match ? { lat: Number(match[1]), lng: Number(match[2]) } : null;
}

const positionText = (lat?: number | null, lng?: number | null) =>
  lat != null && lng != null ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : "";

export function PartnerDialog({
  partner,
  companies,
  ...dialog
}: DialogProps & { partner: DestinationPartner | null; companies: Company[] }) {
  const { busy, error, submit } = useSubmit(dialog);
  const [companyId, setCompanyId] = useState(partner?.companyId ?? "");
  const [place, setPlace] = useState<AddressState>(() => ({
    cityId: partner?.city.id ?? null,
    city: partner?.city.name ?? "",
    commune: partner?.commune ?? "",
    quartier: partner?.quartier ?? "",
    avenue: partner?.avenue ?? "",
    parcelle: partner?.parcelle ?? "",
    lat: partner?.lat ?? null,
    lng: partner?.lng ?? null,
  }));
  const [phone, setPhone] = useState(partner?.phone ?? "");
  const [position, setPosition] = useState(() => positionText(partner?.lat, partner?.lng));
  const [problem, setProblem] = useState<string | null>(null);
  const company = companies.find((row) => row.id === companyId);

  function pickCompany(id: string) {
    setCompanyId(id);
    if (!phone) setPhone(companies.find((row) => row.id === id)?.phone ?? "");
  }

  function changePlace(next: AddressState) {
    setPlace(next);
    // La position suit le GPS et la carte ; changer de ville l'efface.
    if (next.lat !== place.lat || next.lng !== place.lng) setPosition(positionText(next.lat, next.lng));
  }

  function typePosition(text: string) {
    setPosition(text);
    const at = parsePosition(text);
    if (at) setPlace((now) => ({ ...now, ...at }));
  }

  function onSubmit() {
    const at = parsePosition(position);
    const detail = {
      commune: place.commune.trim(),
      quartier: place.quartier.trim(),
      avenue: place.avenue.trim(),
      parcelle: place.parcelle.trim(),
    };
    // Ancien point de retrait en texte libre : on peut le garder tel quel.
    const needsCommune = !partner || Boolean(partner.commune) || Object.values(detail).some(Boolean);
    const newPhone = phone && phone !== (partner?.phone ?? "");
    const refused = !companyId
      ? "Choisissez la société."
      : !place.cityId
        ? "Choisissez la ville."
        : needsCommune && !detail.commune
          ? "Indiquez la commune."
          : newPhone && !isValidContactPhone(phone)
            ? "Numéro de téléphone incomplet."
            : !at
              ? "Position non reconnue : écrivez la latitude puis la longitude, par exemple -11.66, 27.48."
              : null;
    setProblem(refused);
    if (refused || !at) return;
    const values = { ...detail, phone: phone || null, ...at };
    void (partner
      ? submit("PATCH", { type: "partner", id: partner.id, ...values }, "Partenaire modifié")
      : submit("POST", { type: "partner", companyId, cityId: place.cityId, ...values }, "Partenaire ajouté"));
  }

  return (
    <Shell
      title={partner ? `${partner.name} à ${partner.city.name}` : "Partenaire à l’arrivée"}
      description="Société de livraison qui reçoit les colis venus d’autres villes."
      busy={busy}
      error={problem ?? error}
      action="Enregistrer"
      onClose={dialog.onClose}
      onSubmit={onSubmit}
    >
      {partner ? null : (
        <Field
          label="Société"
          hint={
            companies.length === 0
              ? "Aucune société active : créez-la d’abord dans « Partenaires »."
              : company?.address
                ? `Adresse de la société : ${company.address}`
                : undefined
          }
        >
          <select className={controlClass} value={companyId} onChange={(e) => pickCompany(e.target.value)}>
            <option value="">Choisir une société</option>
            {companies.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <p className="text-xs font-semibold">Point de retrait : le client y vient, les livreurs en partent.</p>
      {partner && !partner.commune ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          Adresse actuelle : {partner.address}. Indiquez la commune pour la remplacer par une adresse détaillée.
        </p>
      ) : null}
      <KinshasaAddressForm value={place} onChange={changePlace} keepCity cityLocked={Boolean(partner)} />
      <PhoneField
        id="partner-phone"
        label="Téléphone du point de retrait (vide : celui de la société)"
        required={false}
        value={phone}
        onChange={setPhone}
      />
      <Field
        label="Position (facultatif)"
        hint="Remplie par le GPS ou la carte. Sert au prix et au trajet des livraisons ; vide : centre de la ville."
      >
        <input
          className={controlClass}
          placeholder="-11.66, 27.48"
          value={position}
          onChange={(e) => typePosition(e.target.value)}
        />
      </Field>
    </Shell>
  );
}
