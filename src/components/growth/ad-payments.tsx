"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import { useRef, useState } from "react";
import { toast } from "sonner";

export type AdPaymentRow = {
  id: string;
  amountCents: number;
  currency: string;
  note: string | null;
  createdAt: string;
};

/** Argent réellement reçu pour une campagne : seul lui compte dans les revenus. */
export function AdPayments({
  campaignId,
  receivedCents,
  payments,
  onChange,
}: {
  campaignId: string;
  receivedCents: number;
  payments: AdPaymentRow[];
  onChange: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // La même référence est renvoyée si l'envoi est répété : jamais compté deux fois.
  const key = useRef("");

  async function save() {
    const cents = Math.round(Number(amount.replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      toast.error("Indiquez le montant reçu");
      return;
    }
    setBusy(true);
    key.current ||= crypto.randomUUID();
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/admin/brand-campaigns/${campaignId}/payments`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountCents: cents, note, idempotencyKey: key.current }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Enregistrement impossible");
      return;
    }
    key.current = "";
    setAmount("");
    setNote("");
    setOpen(false);
    toast.success("Paiement reçu enregistré");
    await onChange();
  }

  async function remove(payment: AdPaymentRow) {
    const ok = await askConfirm({
      title: "Retirer ce paiement des revenus ?",
      description: `${formatMoney(payment.amountCents, payment.currency)} saisi par erreur.`,
      confirmLabel: "Retirer",
      destructive: true,
    });
    if (!ok) return;
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/admin/brand-campaigns/${campaignId}/payments?paymentId=${payment.id}`,
      { method: "DELETE" },
    );
    if (!res.ok) {
      toast.error(data?.error ?? "Retrait impossible");
      return;
    }
    await onChange();
  }

  return (
    <div className="border-t border-border px-2.5 py-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <p>
          Reçu : <span className="font-bold">{formatMoney(receivedCents, "USD")}</span>
        </p>
        <button
          type="button"
          className="font-semibold text-primary"
          onClick={() => {
            key.current = "";
            setOpen((v) => !v);
          }}
        >
          {open ? "Fermer" : "Noter un paiement reçu"}
        </button>
      </div>
      {payments.length > 0 ? (
        <ul className="mt-1 space-y-0.5 text-muted-foreground">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                {new Date(p.createdAt).toLocaleDateString("fr-FR")} ·{" "}
                {formatMoney(p.amountCents, p.currency)}
                {p.note ? ` · ${p.note}` : ""}
              </span>
              <button type="button" className="text-destructive" onClick={() => void remove(p)}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="Montant en $"
            aria-label="Montant reçu en dollars"
            className="h-8 w-28 text-xs"
          />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder="Note (facultatif)"
            aria-label="Précision"
            className="h-8 min-w-0 flex-1 text-xs"
          />
          <Button size="sm" className="h-8 text-[11px]" disabled={busy} onClick={() => void save()}>
            Enregistrer
          </Button>
        </div>
      ) : null}
    </div>
  );
}
