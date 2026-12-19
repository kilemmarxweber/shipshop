"use client";

import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import { WALLET_UPDATED_EVENT } from "@/lib/wallet-events";

type Due = {
  count: number;
  amounts: { currency: string; cents: number }[];
  deadline: string | null;
  orders: {
    id: string;
    title: string;
    currency: string;
    cents: number;
    suspended: boolean;
  }[];
};

/**
 * Vendeur qui doit rendre l'argent d'une vente remboursée (après remise ou
 * précommande annulée) : combien, avant quand, et ce qui est bloqué.
 */
export function WalletRefundDue() {
  const [due, setDue] = useState<Due | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void fetchJson<Due>("/api/wallet/refund-due").then(({ res, data }) => {
        if (alive && res.ok) setDue(data);
      });
    load();
    window.addEventListener(WALLET_UPDATED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(WALLET_UPDATED_EVENT, load);
    };
  }, []);

  if (!due?.count) return null;
  const total = due.amounts
    .map((a) => formatMoney(a.cents, a.currency))
    .join(" + ");
  return (
    <div
      className="mb-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
      role="alert"
    >
      <p className="flex items-center gap-2 font-semibold text-destructive">
        <AlertTriangle className="size-4 shrink-0" aria-hidden />
        {total} à rendre
        {due.deadline
          ? ` avant le ${new Date(due.deadline).toLocaleDateString("fr-FR")}`
          : ""}
      </p>
      <p className="mt-1 text-xs leading-relaxed">
        Des acheteurs attendent leur remboursement. Dès que la somme est sur
        votre portefeuille, ils sont remboursés automatiquement. D&apos;ici là,
        retraits et transferts sont bloqués ; passé le délai, vos boutiques sont
        suspendues.
      </p>
      {due.orders.length ? (
        <ul className="mt-2 space-y-0.5 text-xs">
          {due.orders.map((row) => (
            <li key={row.id}>
              {row.title} · {formatMoney(row.cents, row.currency)}
              {row.suspended ? " · délai dépassé" : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
