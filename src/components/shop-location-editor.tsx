"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ShopLocationFields,
  shopLocationPayload,
  type ShopLocationDraft,
} from "@/components/shop-location-fields";
import { DrawerActions } from "@/components/ui/drawer-row";
import { fetchJson } from "@/lib/fetch-json";
import { splitShopAddress } from "@/lib/shop-address";

export type ShopLocation = {
  slug: string;
  cityId?: string | null;
  commune?: string | null;
  quartier?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
};

function draftOf(shop: ShopLocation): ShopLocationDraft {
  return {
    countryIso: null,
    cityId: shop.cityId ?? null,
    commune: shop.commune ?? "",
    quartier: shop.quartier ?? "",
    ...splitShopAddress(shop.address),
    lat: shop.cityId ? (shop.lat ?? null) : null,
    lng: shop.cityId ? (shop.lng ?? null) : null,
  };
}

/** Ville et adresse d'une boutique existante (contenu du tiroir « Localisation »). */
export function ShopLocationEditor({
  shop,
  onSaved,
}: {
  shop: ShopLocation;
  onSaved: () => void | Promise<void>;
}) {
  const [initial] = useState(() => draftOf(shop));
  const [draft, setDraft] = useState(initial);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft.cityId) {
      setMissing(true);
      return;
    }
    setSaving(true);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/shops/${shop.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(shopLocationPayload(draft)),
    });
    if (!res.ok) {
      setSaving(false);
      toast.error(data?.error ?? "Localisation non enregistrée");
      return;
    }
    toast.success("Localisation enregistrée");
    await onSaved();
    setSaving(false);
  }

  return (
    <form onSubmit={(event) => void save(event)} noValidate className="flex flex-col gap-3">
      <ShopLocationFields value={draft} onChange={setDraft} showErrors={missing} withQuartier />
      <DrawerActions
        dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
        saving={saving}
        label="Enregistrer la localisation"
        onCancel={() => {
          setDraft(initial);
          setMissing(false);
        }}
      />
    </form>
  );
}
