"use client";

import { Check, Copy, Hourglass, Radio, Share2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { ATTRIBUTION_DAYS, creatorGainCents, PROMO_NAME, shareText } from "@/lib/creator/creator";
import { fetchJson } from "@/lib/fetch-json";
import { mediaCoverUrl } from "@/lib/media";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

type PromoProduct = {
  id: string;
  title: string;
  images: string[];
  priceCents: number;
  currency: string;
  creatorCommissionBps: number;
  shop: { id: string; name: string; slug: string };
};

type Earnings = {
  opens: number;
  orders: number;
  totals: { currency: string; confirmedCents: number; pendingCents: number }[];
  sales: {
    id: string;
    productTitle: string;
    shopName: string;
    source: "LINK" | "LIVE";
    status: "PENDING" | "CONFIRMED" | "CANCELLED";
    amountCents: number;
    currency: string;
  }[];
};

type PromoShop = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  status: "PENDING" | "ACCEPTED" | "REFUSED" | "REVOKED" | null;
  /** Ma part une fois accepté, en live et par lien (null : le taux de chaque article). */
  liveCommissionBps?: number | null;
  promoBps?: number | null;
};

type Tab = "products" | "earnings" | "lives";

const TABS: { id: Tab; label: string }[] = [
  { id: "products", label: "Produits" },
  { id: "earnings", label: "Mes gains" },
  { id: "lives", label: "Lives" },
];

const SALE_WORDS: Record<Earnings["sales"][number]["status"], string> = {
  PENDING: "En attente de la remise",
  CONFIRMED: "Versé",
  CANCELLED: "Annulé · rien à verser",
};

function percent(bps: number) {
  return `${(bps / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
}

function linkFor(productId: string, code: string) {
  return `${window.location.origin}/product/${productId}?via=${encodeURIComponent(code)}`;
}

/**
 * ShopCreator, « Partage et gagne » : produits à promouvoir avec ton lien,
 * tes gains, et les Business que tu peux présenter en live. Même écran que l'app.
 */
export default function EarnPage() {
  usePageBack({ fallbackHref: "/creator" });
  const { data: session, isPending } = authClient.useSession();
  const [tab, setTab] = useState<Tab>("products");
  const [code, setCode] = useState<string | null>(null);
  const [products, setProducts] = useState<PromoProduct[] | null>(null);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [shops, setShops] = useState<PromoShop[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadShops = useCallback(async () => {
    const { data } = await fetchJson<{ shops?: PromoShop[] }>("/api/growth/creator/shops");
    setShops(data?.shops ?? []);
  }, []);

  useEffect(() => {
    if (!session?.user?.id) return;
    let alive = true;
    void Promise.all([
      fetchJson<{ code?: string | null; products?: PromoProduct[]; error?: string }>("/api/growth/creator/products"),
      fetchJson<Earnings>("/api/growth/creator/earnings"),
      fetchJson<{ shops?: PromoShop[] }>("/api/growth/creator/shops"),
    ]).then(([list, gains, promo]) => {
      if (!alive) return;
      if (!list.res.ok) setError(list.data?.error ?? "ShopCreator indisponible");
      setCode(list.data?.code ?? null);
      setProducts(list.data?.products ?? []);
      setEarnings(gains.data);
      setShops(promo.data?.shops ?? []);
    });
    return () => {
      alive = false;
    };
  }, [session?.user?.id]);

  async function share(product: PromoProduct) {
    if (!code) {
      toast.error("Ce compte n’a pas de code de promoteur");
      return;
    }
    const url = linkFor(product.id, code);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: product.title, url });
        return;
      } catch (error) {
        if ((error as Error)?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(product.id);
      toast.success("Lien copié");
    } catch {
      toast.success(url);
    }
  }

  async function copy(product: PromoProduct) {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(linkFor(product.id, code));
      setCopied(product.id);
      toast.success("Lien copié");
    } catch {
      toast.error("Copie impossible");
    }
  }

  async function request(shop: PromoShop) {
    setBusy(shop.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>("/api/growth/creator/shops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopId: shop.id }),
      });
      if (!res.ok) {
        toast.error(data?.error ?? "Demande impossible");
        return;
      }
      toast.success(`Demande envoyée à ${shop.name}`);
      await loadShops();
    } finally {
      setBusy(null);
    }
  }

  async function withdraw(shop: PromoShop) {
    setBusy(shop.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/growth/creator/shops/${encodeURIComponent(shop.id)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        toast.error(data?.error ?? "Retrait impossible");
        return;
      }
      toast.success(shop.status === "ACCEPTED" ? "Tu ne présentes plus ce Business" : "Demande retirée");
      await loadShops();
    } finally {
      setBusy(null);
    }
  }

  if (isPending) return <PageLoader />;
  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-xl space-y-3 px-4 pb-10 md:px-8">
      <div>
        <h1 className="font-heading text-2xl font-extrabold">{PROMO_NAME}</h1>
        <p className="text-[13px] text-muted-foreground">
          Partage le lien d’un produit. Si la personne l’achète dans les {ATTRIBUTION_DAYS} jours, tu touches la
          commission quand le colis lui est remis.
        </p>
      </div>

      <div role="tablist" className="flex gap-1 rounded-xl bg-muted p-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={cn(
              "h-9 flex-1 rounded-lg text-[13px] font-bold",
              tab === item.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error ? <p className="py-8 text-center text-sm text-muted-foreground">{error}</p> : null}

      {!error && tab === "products" ? (
        products == null ? (
          <PageLoader />
        ) : products.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Aucun produit à commission pour l’instant. Les Business en ajoutent depuis leurs fiches produit.
          </p>
        ) : (
          <ul className="space-y-2">
            {products.map((product) => {
              const cover = mediaCoverUrl(product.images);
              const gain = creatorGainCents(product.priceCents, product.creatorCommissionBps);
              return (
                <li key={product.id} className="flex gap-3 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-2.5">
                  <Link href={`/product/${product.id}`} className="size-16 shrink-0 overflow-hidden rounded-xl bg-muted">
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cover} alt="" loading="lazy" className="size-full object-cover" />
                    ) : null}
                  </Link>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-bold">{product.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {product.shop.name} · {formatMoney(product.priceCents, product.currency)}
                    </p>
                    <p className="text-xs font-bold text-trust">
                      Tu gagnes {formatMoney(gain, product.currency)} · {percent(product.creatorCommissionBps)}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" className="h-8 rounded-lg text-xs font-bold" disabled={!code} onClick={() => void share(product)}>
                        <Share2 className="size-3.5" />
                        Partager
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 rounded-lg text-xs font-bold"
                        disabled={!code}
                        onClick={() => void copy(product)}
                      >
                        {copied === product.id ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied === product.id ? "Copié" : "Copier le lien"}
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : null}

      {!error && tab === "earnings" ? (
        earnings == null ? (
          <PageLoader />
        ) : (
          <div className="space-y-3">
            <section className="grid grid-cols-2 gap-2">
              <div className="rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3">
                <p className="text-xl font-extrabold">{earnings.opens}</p>
                <p className="text-xs text-muted-foreground">ouvertures de tes liens</p>
              </div>
              <div className="rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3">
                <p className="text-xl font-extrabold">{earnings.orders}</p>
                <p className="text-xs text-muted-foreground">commandes venues de toi</p>
              </div>
            </section>
            {earnings.totals.length ? (
              <section className="space-y-1.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
                {earnings.totals.map((row) => (
                  <div key={row.currency} className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-extrabold text-trust">{formatMoney(row.confirmedCents, row.currency)} versés</span>
                    <span className="text-xs text-muted-foreground">
                      {formatMoney(row.pendingCents, row.currency)} en attente
                    </span>
                  </div>
                ))}
                <p className="text-[11px] text-muted-foreground">
                  Versé dans ton portefeuille à la remise du colis. Rien sur une commande annulée ou remboursée.
                </p>
              </section>
            ) : null}
            {earnings.sales.length ? (
              <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
                {earnings.sales.map((sale, index) => (
                  <div
                    key={sale.id}
                    className={cn("flex items-start gap-3 px-3.5 py-2.5", index > 0 && "border-t border-[rgba(127,127,140,0.22)]")}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{sale.productTitle}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {sale.shopName} · {sale.source === "LIVE" ? "live" : "lien"} · {SALE_WORDS[sale.status]}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 text-sm font-extrabold",
                        sale.status === "CONFIRMED" ? "text-trust" : "text-muted-foreground",
                        sale.status === "CANCELLED" && "line-through",
                      )}
                    >
                      {formatMoney(sale.amountCents, sale.currency)}
                    </span>
                  </div>
                ))}
              </section>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Pas encore de vente. Partage un lien depuis l’onglet Produits.
              </p>
            )}
          </div>
        )
      ) : null}

      {!error && tab === "lives" ? (
        shops == null ? (
          <PageLoader />
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Pour présenter les produits d’un Business en live, demande-lui son accord. Une fois accepté, choisis-le au
              lancement du live dans le{" "}
              <Link href="/creator" className="font-bold text-primary">
                Studio créateur
              </Link>
              .
            </p>
            {shops.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Aucun Business à commission pour l’instant.</p>
            ) : (
              <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
                {shops.map((shop, index) => (
                  <div
                    key={shop.id}
                    className={cn("flex items-center gap-3 px-3.5 py-2.5", index > 0 && "border-t border-[rgba(127,127,140,0.22)]")}
                  >
                    <div className="size-9 shrink-0 overflow-hidden rounded-full bg-muted">
                      {shop.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={shop.logoUrl} alt="" loading="lazy" className="size-full object-cover" />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{shop.name}</p>
                      {shop.status === "ACCEPTED" ? (
                        <p className="flex items-center gap-1 text-xs font-bold text-trust">
                          <Radio className="size-3" aria-hidden />
                          Tu peux le présenter en live
                        </p>
                      ) : shop.status === "PENDING" ? (
                        <p className="flex items-center gap-1 text-xs text-[#f5a524]">
                          <Hourglass className="size-3" aria-hidden />
                          En attente de sa réponse
                        </p>
                      ) : shop.status === "REFUSED" ? (
                        <p className="text-xs text-muted-foreground">Demande refusée</p>
                      ) : shop.status === "REVOKED" ? (
                        <p className="text-xs text-muted-foreground">Accord retiré</p>
                      ) : null}
                      {shareText(shop.liveCommissionBps, shop.promoBps) ? (
                        <p className="text-xs text-muted-foreground">{shareText(shop.liveCommissionBps, shop.promoBps)}</p>
                      ) : null}
                    </div>
                    {shop.status === "PENDING" || shop.status === "ACCEPTED" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 shrink-0 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void withdraw(shop)}
                      >
                        {busy === shop.id ? "…" : shop.status === "ACCEPTED" ? "Arrêter" : "Retirer"}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="h-8 shrink-0 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void request(shop)}
                      >
                        {busy === shop.id ? "…" : "Demander"}
                      </Button>
                    )}
                  </div>
                ))}
              </section>
            )}
          </div>
        )
      ) : null}
    </div>
  );
}
