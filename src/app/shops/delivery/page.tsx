"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bike, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney, cn } from "@/lib/utils";
import { PageLoader } from "@/components/page-loader";
import { ShopPicker } from "@/components/shop-picker";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { centsToUsd, usdToCents } from "@/lib/amount-input";

type PricingMode = "PER_KM" | "FLAT_ZONE" | "COMMUNE" | "BUS_STOP";

type ZoneRef = {
  id: string;
  name: string;
  commune: string;
  kind: string;
  pricingMode: PricingMode;
  baseCents: number;
  ratePerKmCents: number;
  flatCents: number | null;
};

type Rate = {
  id?: string;
  zoneId: string | null;
  pricingMode: PricingMode;
  baseCents: number;
  ratePerKmCents: number;
  flatCents: number | null;
  zone?: { id: string; commune: string; name: string } | null;
};

type Courier = {
  id: string;
  name: string;
  phone: string;
  address?: string | null;
  lat: number;
  lng: number;
  zoneId: string | null;
  shopId: string | null;
  isAvailable: boolean;
  zone?: { id: string; commune: string } | null;
  shop?: { id: string; name: string } | null;
};

type ShopOpt = { id: string; name: string; slug: string };

const MODES: { value: PricingMode; label: string }[] = [
  { value: "PER_KM", label: "Par km" },
  { value: "FLAT_ZONE", label: "Forfait zone" },
  { value: "COMMUNE", label: "Forfait commune" },
  { value: "BUS_STOP", label: "Arrêt de bus" },
];


export default function ShopDeliveryPage() {
  const { data: session, isPending } = authClient.useSession();
  const [tab, setTab] = useState<"couriers" | "rates">("couriers");
  const [loading, setLoading] = useState(true);
  const [shops, setShops] = useState<ShopOpt[]>([]);
  const [shopId, setShopId] = useState("");
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [zones, setZones] = useState<ZoneRef[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Les livreurs se gèrent par l'équipe ShipShop (ou leur partenaire) : une boutique consulte. */
  const [canManageCouriers, setCanManageCouriers] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const [newCourier, setNewCourier] = useState({
    name: "",
    phone: "",
    address: "",
    lat: "-4.305",
    lng: "15.311",
    zoneId: "",
  });

  const activeShop = useMemo(
    () => shops.find((s) => s.id === shopId),
    [shops, shopId],
  );

  async function loadCouriers(forShop?: string) {
    const q = forShop ? `?shopId=${encodeURIComponent(forShop)}` : "";
    const { res, data } = await fetchJson<{
      couriers?: Courier[];
      shops?: ShopOpt[];
      scope?: string;
      error?: string;
    }>(`/api/shops/delivery/couriers${q}`);
    if (!res.ok) {
      toast.error(data?.error ?? "Impossible de charger les livreurs");
      return;
    }
    setCanManageCouriers(data?.scope === "platform");
    // Sans boutique demandée, la réponse couvre toutes les boutiques : on ne
    // garde que celle que l'écran affiche.
    const shown = forShop ?? (shopId || data?.shops?.[0]?.id);
    setCouriers((data?.couriers ?? []).filter((c) => c.shopId === shown));
    if (data?.shops?.length) {
      setShops(data.shops);
      if (!forShop && !shopId) setShopId(data.shops[0]!.id);
    }
  }

  async function loadRates(forShop: string) {
    const { res, data } = await fetchJson<{
      rates?: Rate[];
      zones?: ZoneRef[];
      shops?: ShopOpt[];
      error?: string;
    }>(`/api/shops/delivery/rates?shopId=${encodeURIComponent(forShop)}`);
    if (!res.ok) {
      toast.error(data?.error ?? "Impossible de charger les tarifs");
      return;
    }
    setRates(
      (data?.rates ?? []).map((r) => ({
        zoneId: r.zoneId,
        pricingMode: r.pricingMode,
        baseCents: r.baseCents,
        ratePerKmCents: r.ratePerKmCents,
        flatCents: r.flatCents,
        zone: r.zone,
      })),
    );
    setZones(data?.zones ?? []);
    if (data?.shops?.length) setShops(data.shops);
  }

  useEffect(() => {
    if (!session) return;
    (async () => {
      await loadCouriers();
      setLoading(false);
    })();
  }, [session]);

  useEffect(() => {
    if (!shopId || !session) return;
    void loadCouriers(shopId);
    void loadRates(shopId);
  }, [shopId, session]);

  async function createCourier() {
    if (!shopId) return;
    setBusyId("new");
    const { res, data } = await fetchJson<{ error?: string }>(
      "/api/shops/delivery/couriers",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newCourier.name,
          phone: newCourier.phone,
          address: newCourier.address,
          lat: Number(newCourier.lat),
          lng: Number(newCourier.lng),
          zoneId: newCourier.zoneId || null,
          shopId,
        }),
      },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Échec");
      return;
    }
    const credentials = (data as { credentials?: { login: string; temporaryPassword: string } | null })
      ?.credentials;
    if (credentials) {
      // Montré une seule fois : à transmettre au livreur, qui le changera.
      const text = `ShipShop — compte livreur\nNuméro : ${credentials.login}\nMot de passe provisoire : ${credentials.temporaryPassword}\nÀ changer à la première connexion.`;
      toast.success("Livreur ajouté · compte créé", {
        description: `Numéro : ${credentials.login} · Mot de passe provisoire : ${credentials.temporaryPassword}`,
        duration: Infinity,
        action: { label: "Copier", onClick: () => void navigator.clipboard?.writeText(text) },
      });
    } else {
      toast.success("Livreur ajouté");
    }
    setNewCourier({
      name: "",
      phone: "",
      address: "",
      lat: "-4.305",
      lng: "15.311",
      zoneId: "",
    });
    await loadCouriers(shopId);
  }

  async function patchCourier(id: string, patch: Record<string, unknown>) {
    setBusyId(id);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/shops/delivery/couriers/${id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Échec");
      return;
    }
    await loadCouriers(shopId);
  }

  async function deleteCourier(id: string) {
    const ok = await confirm({
      title: "Supprimer le livreur ?",
      description: "Supprimer ce livreur ?",
      confirmLabel: "Supprimer",
    });
    if (!ok) return;
    setBusyId(id);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/shops/delivery/couriers/${id}`,
      { method: "DELETE" },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Échec");
      return;
    }
    toast.success("Supprimé");
    await loadCouriers(shopId);
  }

  function addRateForZone(zoneId: string | null) {
    const z = zoneId ? zones.find((x) => x.id === zoneId) : null;
    setRates((prev) => [
      ...prev,
      {
        zoneId,
        pricingMode: z?.pricingMode ?? "PER_KM",
        baseCents: z?.baseCents ?? 250,
        ratePerKmCents: z?.ratePerKmCents ?? 55,
        flatCents: z?.flatCents ?? z?.baseCents ?? 500,
      },
    ]);
  }

  async function saveRates() {
    if (!shopId) return;
    setBusyId("rates");
    const { res, data } = await fetchJson<{ error?: string }>(
      "/api/shops/delivery/rates",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopId, rates }),
      },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Échec");
      return;
    }
    toast.success("Tarifs enregistrés");
    await loadRates(shopId);
  }

  // Tant que la session ou les boutiques arrivent, ni « Connectez-vous » ni « Aucune boutique ».
  if (!session && !isPending) {
    return (
      <div className="px-5 py-16 text-center text-sm text-muted-foreground">
        Connectez-vous pour gérer la livraison
      </div>
    );
  }
  if (!session || loading) return <PageLoader />;
  if (shops.length === 0) {
    return (
      <div className="px-5 py-16 text-center">
        <p className="text-sm text-muted-foreground">Aucune boutique</p>
        <Link href="/shops" className="mt-3 text-sm text-primary underline">
          Mes boutiques
        </Link>
      </div>
    );
  }

  const usedZoneIds = new Set(rates.map((r) => r.zoneId).filter(Boolean));

  return (
    <div className="space-y-4 px-4 py-4 pb-24">
      <div>
        <h1 className="font-heading text-lg font-bold">Livraison</h1>
        <p className="text-xs text-muted-foreground">
          Livreurs et tarifs de{" "}
          <span className="font-semibold text-foreground">
            {activeShop?.name ?? "…"}
          </span>
        </p>
      </div>

      <ShopPicker shops={shops} value={shopId} onChange={setShopId} />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab("couriers")}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold",
            tab === "couriers"
              ? "bg-primary text-primary-foreground"
              : "border border-border",
          )}
        >
          <Bike className="size-3.5" />
          Livreurs
        </button>
        <button
          type="button"
          onClick={() => setTab("rates")}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold",
            tab === "rates"
              ? "bg-primary text-primary-foreground"
              : "border border-border",
          )}
        >
          Tarifs
        </button>
      </div>

      {tab === "couriers" && (
        <div className="space-y-4">
          {!canManageCouriers && (
            <p className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
              Les livreurs sont gérés par l&apos;équipe ShipShop et les partenaires de
              livraison. Vous voyez ici ceux qui travaillent pour votre boutique.
            </p>
          )}
          {canManageCouriers && (
          <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
            <p className="text-xs font-semibold">Ajouter un livreur</p>
            <div className="grid grid-cols-2 gap-2">
              <Input
                placeholder="Nom"
                value={newCourier.name}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, name: e.target.value })
                }
              />
              <Input
                placeholder="Téléphone"
                value={newCourier.phone}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, phone: e.target.value })
                }
              />
              <Input
                className="col-span-2"
                placeholder="Adresse physique (quartier / avenue)"
                value={newCourier.address}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, address: e.target.value })
                }
              />
              <Input
                placeholder="Lat"
                value={newCourier.lat}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, lat: e.target.value })
                }
              />
              <Input
                placeholder="Lng"
                value={newCourier.lng}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, lng: e.target.value })
                }
              />
              <select
                className="col-span-2 flex h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
                value={newCourier.zoneId}
                onChange={(e) =>
                  setNewCourier({ ...newCourier, zoneId: e.target.value })
                }
              >
                <option value="">Zone (optionnel)</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.commune}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              className="w-full gap-1.5"
              disabled={
                busyId === "new" ||
                !newCourier.name.trim() ||
                !newCourier.phone.trim() ||
                !newCourier.address.trim()
              }
              onClick={() => void createCourier()}
            >
              <Plus className="size-3.5" />
              Ajouter
            </Button>
          </div>
          )}

          {couriers.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Aucun livreur pour cette boutique
            </p>
          ) : (
            <ul className="space-y-2">
              {couriers.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center gap-3 rounded-xl border border-border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{c.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {c.phone}
                      {c.zone ? ` · ${c.zone.commune}` : ""}
                    </p>
                    {c.address && (
                      <p className="truncate text-[11px] text-muted-foreground">
                        {c.address}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busyId === c.id || !canManageCouriers}
                    onClick={() =>
                      void patchCourier(c.id, {
                        isAvailable: !c.isAvailable,
                      })
                    }
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[10px] font-bold",
                      c.isAvailable
                        ? "bg-emerald-500/15 text-emerald-600"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {c.isAvailable ? "Dispo" : "Off"}
                  </button>
                  {canManageCouriers && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="px-2 text-destructive"
                      disabled={busyId === c.id}
                      onClick={() => void deleteCourier(c.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "rates" && (
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">
            Ces tarifs servent seulement quand vos propres livreurs font la
            course : le transport vous revient, moins la commission ShipShop.
            Sinon le tarif de la société de livraison s&apos;applique.
          </p>

          <div className="flex flex-wrap gap-1.5">
            {!rates.some((r) => r.zoneId === null) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() => addRateForZone(null)}
              >
                + Défaut boutique
              </Button>
            )}
            {zones
              .filter((z) => !usedZoneIds.has(z.id))
              .slice(0, 8)
              .map((z) => (
                <Button
                  key={z.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => addRateForZone(z.id)}
                >
                  + {z.commune}
                </Button>
              ))}
          </div>

          {rates.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aucun override — tarifs plateforme appliqués
            </p>
          ) : (
            <ul className="space-y-2">
              {rates.map((r, i) => (
                <li
                  key={`${r.zoneId ?? "default"}-${i}`}
                  className="space-y-2 rounded-xl border border-border p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">
                      {r.zoneId
                        ? (r.zone?.commune ??
                          zones.find((z) => z.id === r.zoneId)?.commune ??
                          "Zone")
                        : "Défaut boutique"}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="px-2 text-destructive"
                      onClick={() =>
                        void askConfirm({ title: "Retirer ce tarif ?", confirmLabel: "Retirer" }).then((sure) => {
                          if (sure) setRates((prev) => prev.filter((_, j) => j !== i));
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                  <select
                    className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm"
                    value={r.pricingMode}
                    onChange={(e) => {
                      const pricingMode = e.target.value as PricingMode;
                      setRates((prev) =>
                        prev.map((row, j) =>
                          j === i ? { ...row, pricingMode } : row,
                        ),
                      );
                    }}
                  >
                    {MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="text-[10px] font-semibold uppercase text-muted-foreground">
                      Base $
                      <Input
                        className="mt-1"
                        value={centsToUsd(r.baseCents)}
                        onChange={(e) => {
                          const baseCents = usdToCents(e.target.value);
                          setRates((prev) =>
                            prev.map((row, j) =>
                              j === i ? { ...row, baseCents } : row,
                            ),
                          );
                        }}
                      />
                    </label>
                    <label className="text-[10px] font-semibold uppercase text-muted-foreground">
                      $/km
                      <Input
                        className="mt-1"
                        value={centsToUsd(r.ratePerKmCents)}
                        onChange={(e) => {
                          const ratePerKmCents = usdToCents(e.target.value);
                          setRates((prev) =>
                            prev.map((row, j) =>
                              j === i ? { ...row, ratePerKmCents } : row,
                            ),
                          );
                        }}
                      />
                    </label>
                    <label className="text-[10px] font-semibold uppercase text-muted-foreground">
                      Forfait $
                      <Input
                        className="mt-1"
                        value={centsToUsd(r.flatCents ?? 0)}
                        onChange={(e) => {
                          const flatCents = usdToCents(e.target.value);
                          setRates((prev) =>
                            prev.map((row, j) =>
                              j === i ? { ...row, flatCents } : row,
                            ),
                          );
                        }}
                      />
                    </label>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Aperçu PER_KM 5 km :{" "}
                    {formatMoney(r.baseCents + 5 * r.ratePerKmCents)}
                  </p>
                </li>
              ))}
            </ul>
          )}

          <Button
            type="button"
            className="w-full gap-1.5"
            disabled={busyId === "rates"}
            onClick={() => void saveRates()}
          >
            <Save className="size-3.5" />
            Enregistrer les tarifs
          </Button>
        </div>
      )}
      <ConfirmDialog />
    </div>
  );
}
