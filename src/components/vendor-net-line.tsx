"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { parseCurrency } from "@/lib/money";
import { saleFeeCents } from "@/lib/platform-fee-math";
import { ratePct } from "@/lib/settlement";
import { formatMoney } from "@/lib/utils";

/** Pour le vendeur seulement : ce qu'il touchera, au taux actuel de sa boutique. */
export function VendorNetLine({
  shopId,
  priceCents,
  currency,
  className,
}: {
  shopId: string;
  priceCents: number;
  currency?: string | null;
  className?: string;
}) {
  const [rate, setRate] = useState<{ shopId: string; bps: number } | null>(null);
  useEffect(() => {
    let stop = false;
    void fetchJson<{ feeBps?: number }>(`/api/shops/fee-rate?shopId=${encodeURIComponent(shopId)}`).then(
      ({ res, data }) => {
        if (!stop && res.ok && data?.feeBps != null) setRate({ shopId, bps: data.feeBps });
      },
    );
    return () => {
      stop = true;
    };
  }, [shopId]);

  // Pas de taux, pas de chiffre : mieux vaut rien qu'un montant faux.
  if (!rate || rate.shopId !== shopId) return null;
  const code = parseCurrency(currency);
  const fee = saleFeeCents(priceCents, code, undefined, 0, rate.bps);
  return (
    <p className={className ?? "text-[11px] leading-snug text-muted-foreground"}>
      Prix {formatMoney(priceCents, code)} · Vous encaissez{" "}
      <span className="font-semibold text-trust">{formatMoney(priceCents - fee, code)}</span>
      {" · "}
      Commission Kuetu Shop {formatMoney(fee, code)} ({ratePct(rate.bps)})
    </p>
  );
}
