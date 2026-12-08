"use client";

import { ChevronRight, MapPin } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { fetchJson } from "@/lib/fetch-json";

/**
 * Boutiques près de l'acheteur (carte « Boutiques près de toi » du fil) et
 * alertes : boutique toute proche qui a un article aimé / très aimé.
 * Port de `NearbyShopsCard` + `feed-nearby` mobile.
 */
export type NearbyShop = {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  km: number;
  productsCount: number;
  likedByMe: number;
  likes: number;
  topProduct: {
    id: string;
    title: string;
    image: string | null;
    likes: number;
  } | null;
};

export type NearbyAlert = {
  shopId: string;
  slug: string;
  shopName: string;
  km: number;
  productId: string;
  productTitle: string;
  image: string | null;
  reason: "liked" | "popular";
};

export function formatKm(km: number) {
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`;
  return `${km.toFixed(1).replace(".", ",")} km`;
}


const ALERT_KEY = "feed.nearby.alert.v1";

/** Boutiques proches (position déjà autorisée) + alerte du jour. */
export function useNearbyShops(near: { lat: number; lng: number } | null, enabled: boolean) {
  const router = useRouter();
  // ~1 km de précision : pas de requête à chaque déplacement.
  const lat = near ? Number(near.lat.toFixed(2)) : null;
  const lng = near ? Number(near.lng.toFixed(2)) : null;
  const [data, setData] = useState<{ shops: NearbyShop[]; alerts: NearbyAlert[] } | null>(null);

  useEffect(() => {
    if (!enabled || lat === null || lng === null || !near) return;
    let alive = true;
    void fetchJson<{ shops?: NearbyShop[]; alerts?: NearbyAlert[] }>(
      `/api/feed/nearby?lat=${near.lat.toFixed(4)}&lng=${near.lng.toFixed(4)}`,
    )
      .then(({ res, data: body }) => {
        if (!alive || !res.ok) return;
        setData({ shops: body?.shops ?? [], alerts: body?.alerts ?? [] });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // near lu au moment de la requête ; la clé arrondie suffit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, lat, lng]);

  // Alerte dans l'app : une seule par jour (le serveur envoie aussi la push).
  const alert = enabled ? data?.alerts[0] : undefined;
  useEffect(() => {
    if (!alert) return;
    const key = `${new Date().toISOString().slice(0, 10)}:${alert.shopId}`;
    try {
      if (window.localStorage.getItem(ALERT_KEY) === key) return;
      window.localStorage.setItem(ALERT_KEY, key);
    } catch {
      /* stockage indisponible : on montre quand même */
    }
    const where = formatKm(alert.km);
    toast(
      alert.reason === "liked"
        ? `📍 ${alert.shopName} est à ${where} : « ${alert.productTitle} » que tu as aimé y est dispo.`
        : `📍 Très aimé à ${where} : « ${alert.productTitle} » chez ${alert.shopName}.`,
      {
        duration: 9000,
        action: {
          label: "Voir",
          onClick: () => {
            router.push(`/product/${encodeURIComponent(alert.productId)}`);
          },
        },
      },
    );
  }, [alert, router]);

  return enabled ? (data?.shops ?? null) : null;
}

/** Carte plein écran du fil : boutiques proches, classées pour l'acheteur. */
export function NearbyShopsCard({ shops }: { shops: NearbyShop[] }) {
  return (
    <div className="flex size-full flex-col justify-center bg-[#0B0B10] px-4 pt-24 pb-28 text-white">
      <div className="mx-auto w-full max-w-md">
        <div className="flex items-center gap-2">
          <MapPin className="size-5 text-[#FF7A1A]" />
          <h2 className="text-[22px] font-black">Boutiques près de toi</h2>
        </div>
        <p className="mt-1 text-[13px] font-semibold text-white/65">
          Selon ta position et les articles que tu aimes
        </p>
        <ul className="mt-4 space-y-2.5">
          {shops.slice(0, 5).map((shop) => {
            const image = shop.topProduct?.image ?? shop.logoUrl;
            const hot = (shop.topProduct?.likes ?? 0) >= 12;
            return (
              <li key={shop.id}>
                <Link
                  href={`/shop/${shop.slug}`}
                  aria-label={`Boutique ${shop.name}`}
                  className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-2.5 transition hover:bg-white/10 active:scale-[0.99]"
                >
                  <span className="h-[72px] w-[58px] shrink-0 overflow-hidden rounded-xl bg-[#1c1c24]">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={image} alt="" loading="lazy" className="size-full object-cover" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-extrabold">{shop.name}</span>
                    <span className="mt-0.5 block truncate text-xs font-semibold text-white/70">
                      à {formatKm(shop.km)} · {shop.productsCount} article
                      {shop.productsCount > 1 ? "s" : ""}
                    </span>
                    {shop.topProduct ? (
                      <span className="mt-0.5 block truncate text-xs text-white/85">
                        {shop.topProduct.title}
                      </span>
                    ) : null}
                    {shop.likedByMe > 0 ? (
                      <span className="mt-0.5 block text-[11px] font-extrabold text-[#FF5A7A]">
                        ♥ {shop.likedByMe} article{shop.likedByMe > 1 ? "s" : ""} que tu aimes
                      </span>
                    ) : hot ? (
                      <span className="mt-0.5 block text-[11px] font-extrabold text-[#FF5A1F]">
                        🔥 Très aimé
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight className="size-[18px] shrink-0 text-white/50" />
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-center text-xs font-bold text-white/45">Glisse pour continuer</p>
      </div>
    </div>
  );
}
