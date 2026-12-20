"use client";

import { useState } from "react";
import { useCities } from "@/components/city-select";
import { SearchSelect } from "@/components/search-select";
import { Shell, useSubmit, type DialogProps } from "./dialogs";
import { cityOptions, controlClass, Field, type Company, type DestinationPartner } from "./shared";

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

export function PartnerDialog({
  partner,
  companies,
  ...dialog
}: DialogProps & { partner: DestinationPartner | null; companies: Company[] }) {
  const { busy, error, submit } = useSubmit(dialog);
  const { cities, countries } = useCities();
  const [companyId, setCompanyId] = useState(partner?.companyId ?? "");
  const [cityId, setCityId] = useState<string | null>(partner?.city.id ?? null);
  const [address, setAddress] = useState(partner?.address ?? "");
  const [phone, setPhone] = useState(partner?.phone ?? "");
  const [position, setPosition] = useState(partner?.lat != null ? `${partner.lat}, ${partner.lng}` : "");
  const [problem, setProblem] = useState<string | null>(null);

  function pickCompany(id: string) {
    setCompanyId(id);
    const company = companies.find((row) => row.id === id);
    if (!address) setAddress(company?.address ?? "");
    if (!phone) setPhone(company?.phone ?? "");
  }

  function onSubmit() {
    const at = parsePosition(position);
    const refused = !companyId
      ? "Choisissez la société."
      : !cityId
        ? "Choisissez la ville."
        : !at
          ? "Position non reconnue : écrivez la latitude puis la longitude, par exemple -11.66, 27.48."
          : null;
    setProblem(refused);
    if (refused || !at) return;
    const values = { address, phone: phone.trim() || null, ...at };
    void (partner
      ? submit("PATCH", { type: "partner", id: partner.id, ...values }, "Partenaire modifié")
      : submit("POST", { type: "partner", companyId, cityId, ...values }, "Partenaire ajouté"));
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
        <>
          <Field
            label="Société"
            hint={companies.length === 0 ? "Aucune société active : créez-la d’abord dans « Partenaires »." : undefined}
          >
            <select className={controlClass} value={companyId} onChange={(e) => pickCompany(e.target.value)}>
              <option value="">Choisir une société</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="space-y-1">
            <label htmlFor="partner-city" className="text-xs font-semibold">
              Ville d’arrivée
            </label>
            <SearchSelect
              id="partner-city"
              options={cityOptions(cities, countries)}
              value={cityId}
              onChange={setCityId}
              placeholder="Chercher une ville"
              empty="Ville absente : ajoutez-la dans l’onglet « Villes »."
            />
          </div>
        </>
      )}
      <Field label="Adresse du point de retrait" hint="Le client la voit pour venir chercher son colis.">
        <input
          className={controlClass}
          required
          minLength={5}
          maxLength={200}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>
      <Field label="Téléphone (facultatif)" hint="Vide : celui de la société.">
        <input
          type="tel"
          className={controlClass}
          maxLength={30}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <Field
        label="Position (facultatif)"
        hint="Latitude, longitude. Sert au prix et au trajet des livraisons ; vide : centre de la ville."
      >
        <input
          className={controlClass}
          placeholder="-11.66, 27.48"
          value={position}
          onChange={(e) => setPosition(e.target.value)}
        />
      </Field>
    </Shell>
  );
}
