"use client";

import { ExportButtons } from "@/components/reports/export-buttons";
import { PageLoader } from "@/components/page-loader";
import { ShopPicker } from "@/components/shop-picker";
import { TransactionDetail } from "@/components/admin-transactions/detail";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

type Row = {
  id: string;
  kind: string;
  at: string;
  title: string;
  who: string | null;
  shopName: string | null;
  amountCents: number | null;
  currency: string;
  status: string;
  state: "pending" | "done" | "failed";
  reason: string | null;
  orderId: string | null;
};

type Counters = {
  cancels: number;
  returns: number;
  issues: number;
  withdrawals: number;
  deposits: number;
  refunds: number;
};

type Payload = {
  rows?: Row[];
  nextCursor?: string | null;
  counters?: Counters | null;
  shops?: { id: string; name: string }[] | null;
  error?: string;
};

const TYPES = [
  ["all", "Tout"],
  ["sale", "Achats et ventes"],
  ["deposit", "Dépôts"],
  ["withdrawal", "Retraits"],
  ["refund", "Remboursements"],
  ["request", "Demandes"],
  ["transfer", "Envois"],
  ["service", "Services payés"],
] as const;

const STATE_STYLE = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  failed: "bg-red-500/15 text-red-700 dark:text-red-300",
};

const field = "h-9 min-w-0 rounded-lg border border-border bg-surface-2 px-2 text-xs";

function TransactionsInner() {
  const { data: session, isPending } = authClient.useSession();
  const asked = useSearchParams().get("type");
  const [type, setType] = useState(asked && TYPES.some(([key]) => key === asked) ? asked : "all");
  const [state, setState] = useState("all");
  const [period, setPeriod] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [shopId, setShopId] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [counters, setCounters] = useState<Counters | null>(null);
  const [shops, setShops] = useState<{ id: string; name: string }[]>([]);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  // Seule la dernière demande affichée compte, même si une plus lente arrive après.
  const latest = useRef(0);

  const load = useCallback(
    async (after: string | null = null) => {
      const ticket = ++latest.current;
      setLoading(true);
      const query = new URLSearchParams({ type, state, period });
      if (from) query.set("from", from);
      if (to) query.set("to", to);
      if (shopId) query.set("shopId", shopId);
      if (after) query.set("cursor", after);
      const { res, data } = await fetchJson<Payload>(`/api/admin/transactions?${query}`);
      if (ticket !== latest.current) return;
      setLoading(false);
      if (res.status === 403) {
        setAllowed(false);
        return;
      }
      setAllowed(true);
      if (!res.ok) {
        setError(data?.error ?? "Suivi indisponible");
        return;
      }
      setError("");
      setRows((current) => (after ? [...current, ...(data?.rows ?? [])] : (data?.rows ?? [])));
      setCursor(data?.nextCursor ?? null);
      if (data?.counters) setCounters(data.counters);
      if (data?.shops) setShops(data.shops);
    },
    [type, state, period, from, to, shopId],
  );

  const userId = session?.user?.id;
  useEffect(() => {
    if (userId) void Promise.resolve().then(() => load());
  }, [userId, load]);

  if (isPending || (session && allowed === null)) return <PageLoader />;
  if (!session || allowed === false) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted-foreground">
        Réservé à l’équipe Kwetu Shop.
      </p>
    );
  }

  const watch: [string, number, string, string][] = counters
    ? [
        ["Annulations à décider", counters.cancels, "request", "pending"],
        ["Colis à revenir", counters.returns, "request", "pending"],
        ["Signalements ouverts", counters.issues, "request", "pending"],
        ["Retraits en attente", counters.withdrawals, "withdrawal", "pending"],
        ["Dépôts attendus", counters.deposits, "deposit", "pending"],
        ["Remboursements attendus", counters.refunds, "refund", "pending"],
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="font-heading text-xl font-bold">Suivi des transactions</h1>
      <p className="text-xs text-muted-foreground">
        Achats, ventes, dépôts, retraits, remboursements et demandes de toutes les boutiques.
      </p>

      {watch.some(([, count]) => count > 0) ? (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {watch
            .filter(([, count]) => count > 0)
            .map(([label, count, nextType, nextState]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setType(nextType);
                  setState(nextState);
                  setPeriod("all");
                  setFrom("");
                  setTo("");
                }}
                className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-left"
              >
                <span className="block text-lg font-bold">{count}</span>
                <span className="text-[11px] text-muted-foreground">{label}</span>
              </button>
            ))}
        </div>
      ) : null}

      <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
        {TYPES.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setType(key)}
            aria-pressed={type === key}
            className={cn(
              "h-8 shrink-0 rounded-full px-3 text-xs font-semibold",
              type === key ? "bg-primary text-primary-foreground" : "bg-surface-2 text-muted-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select aria-label="Statut" value={state} onChange={(e) => setState(e.target.value)} className={field}>
          <option value="all">Tous les statuts</option>
          <option value="pending">En cours</option>
          <option value="done">Terminé</option>
          <option value="failed">Annulé ou échoué</option>
        </select>
        <select
          aria-label="Période"
          value={from || to ? "custom" : period}
          onChange={(e) => {
            setPeriod(e.target.value);
            setFrom("");
            setTo("");
          }}
          className={field}
        >
          {from || to ? <option value="custom">Dates choisies</option> : null}
          <option value="today">Aujourd’hui</option>
          <option value="7d">7 jours</option>
          <option value="30d">30 jours</option>
          <option value="90d">90 jours</option>
          <option value="all">Tout</option>
        </select>
        <ShopPicker
          className="col-span-2 w-full sm:col-span-1"
          shops={shops}
          value={shopId}
          allLabel="Toutes les boutiques"
          onChange={setShopId}
          hideWhenSingle={false}
        />
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          Du
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={cn(field, "flex-1")} />
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          Au
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={cn(field, "flex-1")} />
        </label>
      </div>

      {error ? <p className="mt-4 text-sm text-destructive">{error}</p> : null}

      <div className="mt-3">
        <ExportButtons
          report="transactions"
          query={new URLSearchParams({
            type,
            state,
            period,
            ...(from ? { from } : {}),
            ...(to ? { to } : {}),
            ...(shopId ? { shopId } : {}),
          }).toString()}
        />
      </div>

      <ul className="mt-3 space-y-2">
        {rows.map((row) => (
          <li key={`${row.kind}-${row.id}`}>
            <button
              type="button"
              onClick={() => setOpen(row)}
              className="w-full rounded-xl border border-border bg-surface p-3 text-left"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-semibold">{row.title}</p>
                <p className="shrink-0 text-sm font-bold tabular-nums">
                  {row.amountCents == null ? "—" : formatMoney(row.amountCents, row.currency)}
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-bold", STATE_STYLE[row.state])}>
                  {row.status}
                </span>
                <span>
                  {new Date(row.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                </span>
                {row.who ? <span>{row.who}</span> : null}
                {row.shopName ? <span>· {row.shopName}</span> : null}
              </div>
              {row.reason ? (
                <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{row.reason}</p>
              ) : null}
            </button>
          </li>
        ))}
      </ul>

      {!loading && rows.length === 0 && !error ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Rien sur cette période.</p>
      ) : null}
      {loading ? <p className="py-4 text-center text-xs text-muted-foreground">Chargement…</p> : null}
      {cursor && !loading ? (
        <Button variant="outline" className="mt-3 w-full" onClick={() => void load(cursor)}>
          Afficher plus
        </Button>
      ) : null}

      <Dialog open={Boolean(open)} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
          <DialogTitle className="sr-only">Détail de la transaction</DialogTitle>
          {open ? <TransactionDetail row={open} onChanged={() => void load()} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AdminTransactionsPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <TransactionsInner />
    </Suspense>
  );
}
