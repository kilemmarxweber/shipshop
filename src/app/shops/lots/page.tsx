"use client";

import { CalendarClock, PackagePlus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { dateLabel, daysLeft, LOT_NUMBER_MAX, lotState, type LotState } from "@/lib/lots/lots";
import { cn } from "@/lib/utils";

type Slot = { variantKey: string; optionColor: string | null; optionSize: string | null; quantity: number; untracked: number };
type Lot = {
  id: string;
  variantKey: string;
  optionColor: string | null;
  optionSize: string | null;
  lotNumber: string;
  expiresOn: string | null;
  quantity: number;
  initialQuantity: number;
  expiredQuantity: number;
  soldQuantity: number;
  expired: boolean;
  note: string | null;
};
type LotsView = {
  product: { id: string; title: string; quantity: number; lotTracking: boolean };
  today: string;
  stock: Slot[];
  lots: Lot[];
};

const BADGE: Record<LotState, { label: string; className: string }> = {
  ok: { label: "En vente", className: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  soon: { label: "Bientôt périmé", className: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  expired: { label: "Périmé, retiré", className: "bg-red-500/15 text-red-600 dark:text-red-400" },
  empty: { label: "Épuisé", className: "bg-muted text-muted-foreground" },
};

const variantName = (row: { optionColor: string | null; optionSize: string | null }) =>
  [row.optionColor, row.optionSize].filter(Boolean).join(" · ");

async function fetchLots(productId: string): Promise<{ view: LotsView } | { error: string }> {
  if (!productId) return { error: "Article introuvable" };
  const { res, data } = await fetchJson<LotsView & { error?: string }>(`/api/products/${encodeURIComponent(productId)}/lots`);
  if (!res.ok || !data) return { error: data?.error ?? "Lots indisponibles" };
  return { view: data };
}

/**
 * Lots d'un article (pharmacie, parapharmacie) : numéro, date de péremption,
 * quantités. La vente prend d'abord le lot qui expire le premier ; un lot
 * périmé sort tout seul de la vente. Même écran que l'app.
 */
function ShopLotsInner() {
  usePageBack({ fallbackHref: "/shops/products" });
  const { data: session } = authClient.useSession();
  const productId = useSearchParams().get("productId") ?? "";
  const [view, setView] = useState<LotsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ lotNumber: "", expiresOn: "", quantity: "", variantKey: "", untracked: false, note: "" });
  const [editing, setEditing] = useState<{ id: string; quantity: string; note: string } | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  const apply = useCallback((result: Awaited<ReturnType<typeof fetchLots>>) => {
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setView(result.view);
  }, []);

  useEffect(() => {
    if (!session?.user?.id) return;
    let alive = true;
    void fetchLots(productId).then((result) => {
      if (alive) apply(result);
    });
    return () => {
      alive = false;
    };
  }, [session?.user?.id, productId, apply]);

  async function send(path: string, method: string, body: unknown, done: string) {
    const { res, data } = await fetchJson<LotsView & { error?: string }>(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !data) {
      toast.error(data?.error ?? "Action impossible");
      return false;
    }
    toast.success(done);
    setView(data);
    return true;
  }

  const base = `/api/products/${encodeURIComponent(productId)}/lots`;
  const hasVariants = Boolean(view && view.stock.some((slot) => slot.variantKey));
  const slot = view?.stock.find((row) => row.variantKey === (hasVariants ? form.variantKey : ""));

  async function toggle() {
    if (!view) return;
    const on = !view.product.lotTracking;
    if (!on) {
      const sure = await confirm({
        title: "Couper le suivi par lot ?",
        description: "Le stock se réglera de nouveau à la main et les ventes ne seront plus rattachées à un lot. Les lots restent enregistrés.",
        confirmLabel: "Couper",
        cancelLabel: "Retour",
      });
      if (!sure) return;
    }
    setBusy("toggle");
    try {
      await send(base, "PATCH", { tracking: on }, on ? "Suivi par lot activé" : "Suivi par lot coupé");
    } finally {
      setBusy(null);
    }
  }

  async function addLot() {
    if (!view) return;
    const quantity = Number(form.quantity);
    const variant = view.stock.find((row) => row.variantKey === form.variantKey);
    setBusy("add");
    try {
      const ok = await send(
        base,
        "POST",
        {
          lotNumber: form.lotNumber.trim(),
          expiresOn: form.expiresOn || null,
          quantity: Number.isFinite(quantity) ? Math.floor(quantity) : 0,
          optionColor: hasVariants ? (variant?.optionColor ?? null) : null,
          optionSize: hasVariants ? (variant?.optionSize ?? null) : null,
          source: form.untracked ? "UNTRACKED" : "RECEIPT",
          ...(form.note.trim() ? { note: form.note.trim() } : {}),
        },
        "Lot enregistré",
      );
      if (ok) setForm((prev) => ({ ...prev, lotNumber: "", expiresOn: "", quantity: "", note: "" }));
    } finally {
      setBusy(null);
    }
  }

  async function saveQuantity() {
    if (!editing) return;
    const quantity = Number(editing.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) {
      toast.error("Quantité : un nombre entier positif");
      return;
    }
    setBusy(editing.id);
    try {
      const ok = await send(
        `${base}/${encodeURIComponent(editing.id)}`,
        "PATCH",
        { quantity, ...(editing.note.trim() ? { note: editing.note.trim() } : {}) },
        "Quantité corrigée",
      );
      if (ok) setEditing(null);
    } finally {
      setBusy(null);
    }
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }
  if (error) return <p className="px-5 py-16 text-center text-sm text-muted-foreground">{error}</p>;
  if (!view) return <PageLoader />;

  const tracking = view.product.lotTracking;
  const canAdd =
    busy == null &&
    form.lotNumber.trim().length > 0 &&
    Number(form.quantity) >= 1 &&
    (!hasVariants || Boolean(form.variantKey));

  return (
    <div className="mx-auto max-w-xl space-y-3 px-4 pb-10 md:px-8">
      <div>
        <h1 className="font-heading text-2xl font-extrabold">Lots et péremption</h1>
        <p className="text-[13px] text-muted-foreground">{view.product.title}</p>
      </div>

      <section className="space-y-2.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
        <div className="flex items-start gap-3">
          <CalendarClock aria-hidden className="mt-0.5 size-[18px] shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{tracking ? "Suivi par lot activé" : "Suivi par lot coupé"}</p>
            <p className="text-xs text-muted-foreground">
              {tracking
                ? "Chaque vente prend le lot qui expire le premier. Un lot périmé sort tout seul de la vente. Le stock se règle ici, par lot."
                : "Active-le pour noter le numéro de lot et la date de péremption de chaque arrivée."}
            </p>
          </div>
        </div>
        <Button
          variant={tracking ? "outline" : "default"}
          className="h-11 w-full rounded-xl text-sm font-extrabold"
          disabled={busy != null}
          onClick={() => void toggle()}
        >
          {busy === "toggle" ? "…" : tracking ? "Couper le suivi par lot" : "Activer le suivi par lot"}
        </Button>
      </section>

      <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
        <h2 className="px-3.5 pt-3 text-base font-extrabold">Stock en vente</h2>
        {view.stock.map((row) => (
          <div key={row.variantKey || "article"} className="flex items-center gap-3 px-3.5 py-2">
            <p className="min-w-0 flex-1 text-sm">{variantName(row) || "Article"}</p>
            <p className="text-sm font-bold">{row.quantity}</p>
            {tracking && row.untracked ? (
              <p className="text-xs text-muted-foreground">dont {row.untracked} sans lot</p>
            ) : null}
          </div>
        ))}
        <div className="h-1.5" />
      </section>

      {view.lots.length ? (
        <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
          <h2 className="px-3.5 pt-3 text-base font-extrabold">Lots, dans l’ordre de vente</h2>
          {view.lots.map((lot) => {
            const state = lotState(lot, view.today);
            const left = daysLeft(lot.expiresOn, view.today);
            const open = editing?.id === lot.id;
            return (
              <div key={lot.id} className="space-y-1.5 border-t border-[rgba(127,127,140,0.22)] px-3.5 py-3 first-of-type:border-t-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold">Lot {lot.lotNumber}</p>
                  {variantName(lot) ? <p className="text-xs text-muted-foreground">{variantName(lot)}</p> : null}
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", BADGE[state].className)}>
                    {BADGE[state].label}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {lot.expiresOn
                    ? `Péremption : ${dateLabel(lot.expiresOn)}${state === "soon" && left !== null ? ` (dans ${left} j)` : ""}`
                    : "Sans date de péremption"}
                </p>
                <p className="text-xs">
                  {lot.quantity} en stock sur {lot.initialQuantity} · {lot.soldQuantity} vendu(s)
                  {lot.expiredQuantity ? ` · ${lot.expiredQuantity} périmé(s)` : ""}
                </p>
                {lot.note ? <p className="text-[11px] text-muted-foreground">{lot.note}</p> : null}
                {tracking && !lot.expired ? (
                  open ? (
                    <div className="space-y-2 pt-1">
                      <label className="block text-xs font-bold text-muted-foreground">
                        Nouvelle quantité en stock
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={editing.quantity}
                          onChange={(e) => setEditing({ ...editing, quantity: e.target.value })}
                          className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground"
                        />
                      </label>
                      <label className="block text-xs font-bold text-muted-foreground">
                        Raison (inventaire, casse, rappel…)
                        <input
                          value={editing.note}
                          maxLength={200}
                          onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                          className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground"
                        />
                      </label>
                      <div className="flex gap-2">
                        <Button size="sm" className="h-9 rounded-lg text-xs font-bold" disabled={busy != null} onClick={() => void saveQuantity()}>
                          {busy === lot.id ? "…" : "Enregistrer"}
                        </Button>
                        <Button size="sm" variant="outline" className="h-9 rounded-lg text-xs font-bold" onClick={() => setEditing(null)}>
                          Annuler
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="text-xs font-bold text-primary"
                      onClick={() => setEditing({ id: lot.id, quantity: String(lot.quantity), note: "" })}
                    >
                      Corriger la quantité
                    </button>
                  )
                ) : null}
              </div>
            );
          })}
        </section>
      ) : null}

      {tracking ? (
        <section className="space-y-2.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
          <div className="flex items-center gap-2">
            <PackagePlus aria-hidden className="size-[18px] text-primary" />
            <h2 className="text-base font-extrabold">Ajouter un lot</h2>
          </div>
          {hasVariants ? (
            <label className="block text-xs font-bold text-muted-foreground">
              Variante
              <select
                value={form.variantKey}
                onChange={(e) => setForm({ ...form, variantKey: e.target.value })}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2 text-sm font-normal text-foreground"
              >
                <option value="">Choisis…</option>
                {view.stock.map((row) => (
                  <option key={row.variantKey} value={row.variantKey}>
                    {variantName(row)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="block text-xs font-bold text-muted-foreground">
            Numéro de lot (sur l’emballage)
            <input
              value={form.lotNumber}
              maxLength={LOT_NUMBER_MAX}
              onChange={(e) => setForm({ ...form, lotNumber: e.target.value })}
              placeholder="Ex. L2403A"
              className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-bold text-muted-foreground">
              Péremption
              <input
                type="date"
                value={form.expiresOn}
                min={view.today}
                onChange={(e) => setForm({ ...form, expiresOn: e.target.value })}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2 text-sm font-normal text-foreground"
              />
            </label>
            <label className="block text-xs font-bold text-muted-foreground">
              Quantité
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground"
              />
            </label>
          </div>
          <fieldset className="space-y-2">
            {[
              { value: false, title: "Nouvelle arrivée", hint: "Le stock en vente augmente de cette quantité." },
              {
                value: true,
                title: "Déjà en stock",
                hint: `Range des unités déjà en vente dans ce lot, sans changer le stock${slot ? ` (${slot.untracked} sans lot)` : ""}.`,
              },
            ].map((choice) => (
              <label
                key={choice.title}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5",
                  form.untracked === choice.value ? "border-primary" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="lot-source"
                  checked={form.untracked === choice.value}
                  onChange={() => setForm({ ...form, untracked: choice.value })}
                  className="mt-1 accent-[var(--primary)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">{choice.title}</span>
                  <span className="block text-xs text-muted-foreground">{choice.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button className="h-12 w-full rounded-xl text-[15px] font-extrabold" disabled={!canAdd} onClick={() => void addLot()}>
            {busy === "add" ? "Enregistrement…" : "Enregistrer le lot"}
          </Button>
        </section>
      ) : null}
      <ConfirmDialog />
    </div>
  );
}

export default function ShopLotsPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ShopLotsInner />
    </Suspense>
  );
}
