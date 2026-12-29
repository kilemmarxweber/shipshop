"use client";

/** « Nouveau livreur » par l'équipe Kwetu Shop : bouton, formulaire et identifiants du compte créé. */
import { CredentialsDialog, type ShownCredentials } from "@/components/shop-users/credentials-dialog";
import { FormSection } from "@/components/shop-users/form-parts";
import { CourierForm } from "@/components/shop-users/forms";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchJson } from "@/lib/fetch-json";
import type { CourierCredentials, CourierInput, Zone } from "@/lib/shop-users-client";
import { UserPlus } from "lucide-react";
import { useId, useState } from "react";

type Option = { id: string; name: string };

const SELECT =
  "h-11 w-full min-w-0 rounded-xl border border-input bg-transparent px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function NewCourier({
  zones,
  shopId,
  shops,
  companies,
  onCreated,
}: {
  zones: Zone[];
  /** Livreur de cette boutique ; absent : le rattachement se choisit dans le formulaire. */
  shopId?: string;
  shops?: Option[];
  companies?: Option[];
  onCreated: () => void;
}) {
  const { busy, act } = usePeopleAction();
  const [open, setOpen] = useState(false);
  const [credentials, setCredentials] = useState<ShownCredentials | null>(null);
  const [link, setLink] = useState({ shopId: "", companyId: "", userId: "" });

  async function create(input: CourierInput) {
    const { firstName, lastName, postnom } = input;
    const { res, data } = await fetchJson<{ error?: string; credentials?: CourierCredentials | null }>(
      "/api/shops/delivery/couriers",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          postnom: postnom ?? undefined,
          name: [firstName, postnom, lastName].filter(Boolean).join(" "),
          shopId: shopId ?? (link.shopId || null),
          companyId: link.companyId || null,
          userId: link.userId.trim() || null,
        }),
      },
    );
    if (!res.ok) throw new Error(data?.error ?? "Ajout impossible");
    if (data?.credentials) setCredentials({ ...data.credentials, name: `${firstName} ${lastName}` });
    onCreated();
    return "Livreur ajouté";
  }

  return (
    <>
      <Button
        type="button"
        className="h-11 w-full gap-2 rounded-xl text-sm font-extrabold"
        onClick={() => {
          setLink({ shopId: "", companyId: "", userId: "" });
          setOpen(true);
        }}
      >
        <UserPlus aria-hidden />
        Nouveau livreur
      </Button>
      {open ? (
        <CourierForm
          title="Nouveau livreur"
          submitLabel="Ajouter"
          zones={zones}
          busy={busy}
          onClose={() => setOpen(false)}
          onSubmit={(input) => void act(() => create(input)).then((ok) => ok && setOpen(false))}
        >
          {shopId ? null : (
            <FormSection title="Rattachement" hint="Sans choix, le livreur travaille pour toute la plateforme.">
              <Choice
                label="Boutique"
                none="Toutes les boutiques"
                options={shops ?? []}
                value={link.shopId}
                onChange={(value) => setLink((prev) => ({ ...prev, shopId: value }))}
              />
              <Choice
                label="Partenaire de livraison"
                none="Sans partenaire"
                options={companies ?? []}
                value={link.companyId}
                onChange={(value) => setLink((prev) => ({ ...prev, companyId: value }))}
              />
              <AccountId value={link.userId} onChange={(value) => setLink((prev) => ({ ...prev, userId: value }))} />
            </FormSection>
          )}
        </CourierForm>
      ) : null}
      {credentials ? <CredentialsDialog shown={credentials} onClose={() => setCredentials(null)} /> : null}
    </>
  );
}

function Choice({
  label,
  none,
  options,
  value,
  onChange,
}: {
  label: string;
  none: string;
  options: Option[];
  value: string;
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} className={SELECT} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{none}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function AccountId({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Identifiant d’un compte existant (facultatif)</Label>
      <Input
        id={id}
        value={value}
        autoComplete="off"
        maxLength={60}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 rounded-xl text-base"
      />
      <p className="text-xs leading-[17px] text-muted-foreground">
        Vide : le compte est retrouvé par le numéro, sinon il est créé.
      </p>
    </div>
  );
}
