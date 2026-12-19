"use client";

import { useState } from "react";
import { MapPin } from "lucide-react";
import { toast } from "sonner";
import { findCity, useCities } from "@/components/city-select";
import {
  ShopLocationFields,
  shopLocationPayload,
  type ShopLocationDraft,
} from "@/components/shop-location-fields";
import { Button } from "@/components/ui/button";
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

/** Ville et adresse d'une boutique existante. */
export function ShopLocationEditor({ shop, onSaved }: { shop: ShopLocation; onSaved: () => void }) {
  const { cities } = useCities();
  const [draft, setDraft] = useState<ShopLocationDraft | null>(null);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const city = findCity(cities, shop.cityId);
  const summary = [shop.address, shop.quartier, shop.commune, city?.name].filter(Boolean).join(", ");

  async function save() {
    if (!draft) return;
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
    setSaving(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Localisation non enregistrée");
      return;
    }
    toast.success("Localisation enregistrée");
    setDraft(null);
    onSaved();
  }

  if (!draft) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
        <MapPin className="size-4 shrink-0 text-primary" />
        <p className="min-w-0 flex-1 text-[11px]">
          {shop.cityId ? (
            summary || "Chargement…"
          ) : (
            <span className="text-amber-500">
              {summary ? `${summary} · ` : ""}Ville non indiquée : la livraison est impossible
            </span>
          )}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0"
          onClick={() => {
            setMissing(false);
            setDraft({
              countryIso: null,
              cityId: shop.cityId ?? null,
              commune: shop.commune ?? "",
              quartier: shop.quartier ?? "",
              ...splitShopAddress(shop.address),
              lat: shop.cityId ? (shop.lat ?? null) : null,
              lng: shop.cityId ? (shop.lng ?? null) : null,
            });
          }}
        >
          Modifier
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <ShopLocationFields value={draft} onChange={setDraft} showErrors={missing} withQuartier />
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" disabled={saving} onClick={() => setDraft(null)}>
          Annuler
        </Button>
        <Button type="button" disabled={saving} onClick={() => void save()}>
          {saving ? "…" : "Enregistrer"}
        </Button>
      </div>
    </div>
  );
}
