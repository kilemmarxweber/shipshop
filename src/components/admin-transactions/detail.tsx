"use client";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Detail = {
  title: string;
  status: string;
  facts: { label: string; value: string }[];
  money: { label: string; amountCents: number; currency: string }[];
  history: { at: string; text: string; who: string | null }[];
  orderId: string | null;
  requests: {
    id: string;
    status: string;
    statusLabel: string;
    reason: string;
    decisionNote: string | null;
    who: string;
    createdAt: string;
  }[];
  cancel: {
    situation: string;
    explanation: string;
    refundCents: number;
    currency: string;
    covered: boolean;
    missingCents: number;
  } | null;
};

const when = (at: string) => new Date(at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

async function post(url: string, body: unknown) {
  const { res, data } = await fetchJson<{ error?: string; requestId?: string; status?: string }>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(data?.error ?? "Action impossible");
  return data;
}

/** La décision de l'équipe : annulation directe, demande à trancher ou retour du colis. */
function Decision({ detail, onDone }: { detail: Detail; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const { cancel, orderId } = detail;
  const pending = detail.requests.find((r) => r.status === "PENDING");
  const approved = detail.requests.find((r) => r.status === "APPROVED");
  const blocked = cancel ? ["HANDOVER", "LOSS", "CLOSED"].includes(cancel.situation) : true;

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      setNote("");
      setWriting(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Action impossible");
    } finally {
      setBusy(false);
      await onDone();
    }
  }

  const amount = cancel ? formatMoney(cancel.refundCents, cancel.currency) : "";

  async function accept() {
    if (!cancel) return;
    if (note.trim().length < 5) {
      toast.error("Indiquez le motif de la décision");
      return;
    }
    const ok = await askConfirm({
      title: "Accepter l'annulation ?",
      description: `${cancel.explanation} Montant à rembourser : ${amount}.`,
      confirmLabel: "Accepter",
      destructive: true,
    });
    if (!ok) return;
    await run(async () => {
      // Sans demande en cours, l'équipe en ouvre une : la trace reste la même.
      const requestId =
        pending?.id ??
        (await post(`/api/orders/${orderId}/cancel-request`, { reason: note.trim() }))?.requestId;
      await post(`/api/admin/cancel-requests/${requestId}`, {
        decision: "approve",
        note: note.trim(),
        expectedRefundCents: cancel.refundCents,
      });
    }, "Décision enregistrée");
  }

  async function reject() {
    if (!pending) return;
    if (note.trim().length < 5) {
      toast.error("Indiquez pourquoi vous refusez");
      return;
    }
    await run(
      () => post(`/api/admin/cancel-requests/${pending.id}`, { decision: "reject", note: note.trim() }),
      "Demande refusée",
    );
  }

  async function returned() {
    if (!approved) return;
    const ok = await askConfirm({
      title: "Le colis est bien revenu ?",
      description: `Le client sera remboursé (${amount}).`,
      confirmLabel: "Rembourser",
      destructive: true,
    });
    if (!ok) return;
    await run(
      () => post(`/api/admin/cancel-requests/${approved.id}`, { decision: "returned" }),
      "Client remboursé",
    );
  }

  if (approved) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
        <p className="text-xs">
          Annulation acceptée : le remboursement part quand la boutique confirme le retour du colis.
        </p>
        <Button size="sm" className="mt-2" disabled={busy} onClick={() => void returned()}>
          Le colis est revenu : rembourser
        </Button>
      </div>
    );
  }
  if (!cancel || (!pending && blocked)) return null;

  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs font-bold">{pending ? "Demande à décider" : "Annuler la commande"}</p>
      {pending ? (
        <p className="mt-1 text-xs">
          {pending.who} : {pending.reason}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-muted-foreground">
        {cancel.explanation}
        {blocked ? "" : ` Remboursement : ${amount}.`}
        {cancel.covered ? "" : ` Le vendeur n'a pas assez : il manque ${formatMoney(cancel.missingCents, cancel.currency)}.`}
      </p>
      {pending || writing ? (
        <>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="Motif de la décision (envoyé avec la réponse)"
            aria-label="Motif de la décision"
            className="mt-2 text-xs"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {blocked ? null : (
              <Button size="sm" disabled={busy} onClick={() => void accept()}>
                Accepter et rembourser
              </Button>
            )}
            {pending ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void reject()}>
                Refuser
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setWriting(false)}>
                Retour
              </Button>
            )}
          </div>
        </>
      ) : (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setWriting(true)}>
          Annuler et rembourser
        </Button>
      )}
    </div>
  );
}

export function TransactionDetail({
  row,
  onChanged,
}: {
  row: { id: string; kind: string; orderId: string | null; state: string };
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const byOrder = row.orderId;
    const query = new URLSearchParams(
      byOrder ? { kind: "sale", id: byOrder } : { kind: row.kind, id: row.id },
    );
    const { res, data } = await fetchJson<{ detail?: Detail; error?: string }>(
      `/api/admin/transactions/detail?${query}`,
    );
    if (!res.ok || !data?.detail) {
      setError(data?.error ?? "Détail indisponible");
      return;
    }
    setDetail(data.detail);
  }, [row.id, row.kind, row.orderId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  if (error) return <p className="py-6 text-center text-sm text-destructive">{error}</p>;
  if (!detail) return <p className="py-6 text-center text-xs text-muted-foreground">Chargement…</p>;

  return (
    <div className="space-y-3">
      <div>
        <p className="pr-8 text-base font-bold">{detail.title}</p>
        <p className="text-xs text-muted-foreground">{detail.status}</p>
      </div>

      <dl className="space-y-1 text-xs">
        {detail.facts.map((fact) => (
          <div key={fact.label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="min-w-0 break-words text-right">{fact.value}</dd>
          </div>
        ))}
        {detail.money.map((line) => (
          <div key={line.label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{line.label}</dt>
            <dd className="font-bold tabular-nums">{formatMoney(line.amountCents, line.currency)}</dd>
          </div>
        ))}
      </dl>

      <Decision
        detail={detail}
        onDone={async () => {
          await load();
          onChanged();
        }}
      />

      {row.kind === "issue" ? (
        <Link href="/shops/admin/issues" className="block text-xs font-semibold text-primary">
          Traiter dans « Soucis après remise » →
        </Link>
      ) : null}
      {(row.kind === "deposit" || row.kind === "transfer") && row.state === "pending" ? (
        <Link href="/shops/admin/ledger" className="block text-xs font-semibold text-primary">
          Traiter dans « Paiements » →
        </Link>
      ) : null}

      {detail.requests.filter((r) => r.status !== "PENDING").length > 0 ? (
        <div>
          <p className="text-xs font-bold">Demandes d’annulation</p>
          <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
            {detail.requests
              .filter((r) => r.status !== "PENDING")
              .map((r) => (
                <li key={r.id}>
                  {when(r.createdAt)} · {r.who} : {r.reason} — {r.statusLabel}
                  {r.decisionNote ? ` (${r.decisionNote})` : ""}
                </li>
              ))}
          </ul>
        </div>
      ) : null}

      {detail.history.length > 0 ? (
        <div>
          <p className="text-xs font-bold">Historique</p>
          <ol className="mt-1 space-y-1.5 border-l border-border pl-3 text-xs">
            {detail.history.map((step, index) => (
              <li key={`${step.at}-${index}`}>
                <p>{step.text}</p>
                <p className="text-[10px] text-muted-foreground">
                  {when(step.at)}
                  {step.who ? ` · ${step.who}` : ""}
                </p>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
