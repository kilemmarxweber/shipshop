"use client";

import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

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
  const { data: session, isPending } = authClient.useSession();
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);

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

  if (isPending || (loading && !deals.length)) return <PageLoader />;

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
            Offres privées
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            Négociations individuelles — le prix catalogue reste inchangé.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()}>
          Actualiser
        </Button>
      </div>

      {!deals.length ? (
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
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                    STATUS_STYLE[deal.status] ?? "bg-zinc-100 text-zinc-600",
                  )}
                >
                  {deal.status}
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
