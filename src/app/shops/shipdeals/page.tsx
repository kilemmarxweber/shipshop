"use client";

import { PageLoader } from "@/components/page-loader";
import { PreorderSellerDashboard } from "@/components/shipdeal/preorder-seller-dashboard";
import { PreorderStageBadge } from "@/components/shipdeal/preorder-ui";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { statusWord } from "@/lib/status-words";

type DealRow = {
  id: string;
  token: string;
  status: string;
  publicPriceCents: number;
  negotiatedCents: number;
  discountPercent: number;
  quantity: number;
  totalCents: number;
  currency: string;
  expiresAt: string | null;
  createdAt: string;
  paymentUrl: string;
  product: { id: string; title: string; images: string[] };
  buyer: { id: string; name: string };
  mode?: "IN_STOCK" | "PREORDER";
  stage?: string | null;
};

const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-[#FF6600]/15 text-[#FF6600]",
  COUNTERED: "bg-amber-100 text-amber-800",
  ACCEPTED: "bg-sky-100 text-sky-800",
  PAID: "bg-[#00C853]/15 text-[#00855A]",
  EXPIRED: "bg-zinc-100 text-zinc-500",
  CANCELLED: "bg-zinc-100 text-zinc-500",
  REJECTED: "bg-red-100 text-red-700",
  DRAFT: "bg-zinc-100 text-zinc-600",
};

export default function SellerShipDealsPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <SellerShipDeals />
    </Suspense>
  );
}

function SellerShipDeals() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // `?tab=preorders` : lien des notifications vendeur
  const tab = searchParams.get("tab") === "preorders" ? "preorders" : "offers";
  const { data: session, isPending } = authClient.useSession();
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);

  function selectTab(next: "offers" | "preorders") {
    router.replace(
      next === "preorders" ? "/shops/shipdeals?tab=preorders" : "/shops/shipdeals",
      { scroll: false },
    );
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { res, data } = await fetchJson<{
        deals?: DealRow[];
        error?: string;
      }>("/api/shipdeals?role=seller");
      if (!res.ok) {
        toast.error(data?.error ?? "Chargement impossible");
        return;
      }
      setDeals(data?.deals ?? []);
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Chargement impossible",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!session?.user) return;
    void load();
  }, [session?.user, load]);

  async function cancelDeal(id: string) {
    setActing(id);
    try {
      await fetchJson(`/api/shipdeals/${id}/cancel`, { method: "POST" });
      toast.success("Offre annulée");
      await load();
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "Annulation impossible",
      );
    } finally {
      setActing(null);
    }
  }

  if (isPending || (tab === "offers" && loading && !deals.length)) return <PageLoader />;

  if (!session?.user) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <p className="text-sm text-zinc-600">Connexion requise.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-[#00C853]">
            ShipDeal
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">
            {tab === "preorders" ? "Précommandes" : "Offres privées"}
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            {tab === "preorders"
              ? "Produits payés d’avance : approvisionnez, contrôlez, puis déclarez les colis prêts."
              : "Négociations individuelles — le prix catalogue reste inchangé."}
          </p>
        </div>
        {tab === "offers" ? (
          <Button variant="outline" onClick={() => void load()}>
            Actualiser
          </Button>
        ) : null}
      </div>

      <div className="flex border-b border-zinc-200" role="tablist">
        {(
          [
            ["offers", "Offres"],
            ["preorders", "Précommandes"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => selectTab(key)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition",
              tab === key
                ? "border-[#00C853] text-zinc-900"
                : "border-transparent text-zinc-500 hover:text-zinc-800",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "preorders" ? (
        <PreorderSellerDashboard />
      ) : !deals.length ? (
        <p className="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
          Aucune offre ShipDeal pour le moment. Créez-en une depuis une
          conversation acheteur.
        </p>
      ) : (
        <ul className="space-y-3">
          {deals.map((deal) => (
            <li
              key={deal.id}
              className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">
                    {deal.product.title}
                  </p>
                  <p className="text-sm text-zinc-500">
                    {deal.buyer.name} · qté {deal.quantity}
                  </p>
                  {deal.mode === "PREORDER" ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[#FF6600]/15 px-2 py-0.5 text-[10px] font-semibold text-[#C24E00]">
                        Précommande
                      </span>
                      {deal.stage ? <PreorderStageBadge stage={deal.stage} /> : null}
                    </div>
                  ) : null}
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                    STATUS_STYLE[deal.status] ?? "bg-zinc-100 text-zinc-600",
                  )}
                >
                  {statusWord("shipdeal", deal.status)}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-4 text-sm">
                <div>
                  <p className="text-xs text-zinc-400">Public</p>
                  <p className="line-through text-zinc-500">
                    {formatMoney(deal.publicPriceCents, deal.currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-zinc-400">Négocié</p>
                  <p className="text-lg font-semibold text-[#00C853]">
                    {formatMoney(deal.negotiatedCents, deal.currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-zinc-400">Réduction</p>
                  <p className="text-[#FF6600]">{deal.discountPercent} %</p>
                </div>
                <div className="ml-auto text-right">
                  <p className="text-xs text-zinc-400">Total</p>
                  <p className="font-medium">
                    {formatMoney(deal.totalCents, deal.currency)}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={deal.paymentUrl}
                  target="_blank"
                  className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium"
                >
                  Lien privé
                </Link>
                {["PENDING", "COUNTERED", "ACCEPTED", "DRAFT"].includes(
                  deal.status,
                ) ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={acting === deal.id}
                    onClick={() => void cancelDeal(deal.id)}
                  >
                    Annuler
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
