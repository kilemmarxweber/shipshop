"use client";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type View = {
  role: "BUYER" | "SHOP" | "PLATFORM";
  explanation: string;
  canRequest: boolean;
  canWithdraw: boolean;
  request: { status: string; statusLabel: string; reason: string; decisionNote: string | null } | null;
};

/**
 * Demande d'annulation à Kuetu Shop, quand l'annulation directe n'est plus
 * possible. N'affiche rien si la commande s'annule autrement.
 */
export function CancelRequestCard({ orderId, lazy = false }: { orderId: string; lazy?: boolean }) {
  // `lazy` : dans une liste, on n'interroge le serveur qu'au clic.
  const [asked, setAsked] = useState(!lazy);
  const [view, setView] = useState<View | null>(null);
  const [writing, setWriting] = useState(false);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState<CancelReasonCode>("OTHER");
  const [busy, setBusy] = useState(false);
  const url = `/api/orders/${orderId}/cancel-request`;

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<View>(url);
    setView(res.ok ? data : null);
  }, [url]);

  useEffect(() => {
    if (asked) void Promise.resolve().then(load);
  }, [asked, load]);

  if (!asked) {
    return (
      <button type="button" className="text-xs font-semibold text-primary" onClick={() => setAsked(true)}>
        Demander l’annulation
      </button>
    );
  }
  if (!view) return null;
  const request = view.request && view.request.status !== "WITHDRAWN" ? view.request : null;
  if (!request && !view.canRequest) {
    return lazy ? <p className="text-xs text-muted-foreground">{view.explanation}</p> : null;
  }

  async function send() {
    if (reason.trim().length < 5) {
      toast.error("Expliquez en quelques mots");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim(), ...(view?.role === "SHOP" ? { code } : {}) }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Envoi impossible");
      return;
    }
    toast.success("Demande envoyée à Kuetu Shop");
    setWriting(false);
    setReason("");
    await load();
  }

  async function withdraw() {
    const ok = await askConfirm({
      title: "Retirer la demande d'annulation ?",
      description: "La commande suit son cours.",
      confirmLabel: "Retirer",
      destructive: true,
    });
    if (!ok) return;
    const { res, data } = await fetchJson<{ error?: string }>(url, { method: "DELETE" });
    if (!res.ok) toast.error(data?.error ?? "Retrait impossible");
    await load();
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-3 text-xs">
      {request ? (
        <>
          <p className="font-bold">Demande d’annulation : {request.statusLabel}</p>
          <p className="mt-1 text-muted-foreground">{request.reason}</p>
          {request.decisionNote ? <p className="mt-1">Réponse : {request.decisionNote}</p> : null}
          {view.canWithdraw ? (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => void withdraw()}>
              Retirer ma demande
            </Button>
          ) : null}
        </>
      ) : null}
      {view.canRequest ? (
        writing ? (
          <div className={cn(request && "mt-3")}>
            <p className="text-muted-foreground">
              {view.explanation} L’équipe Kuetu Shop décide.
            </p>
            {view.role === "SHOP" ? (
              <select
                aria-label="Motif"
                value={code}
                onChange={(e) => setCode(e.target.value as CancelReasonCode)}
                className="mt-2 h-9 w-full rounded-lg border border-border bg-surface-2 px-2"
              >
                {Object.entries(CANCEL_REASONS).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                ))}
              </select>
            ) : null}
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder="Pourquoi annuler ?"
              aria-label="Motif de la demande"
              className="mt-2 text-xs"
            />
            <div className="mt-2 flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => void send()}>
                Envoyer la demande
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setWriting(false)}>
                Retour
              </Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" className={cn(request && "mt-2")} onClick={() => setWriting(true)}>
            Demander l’annulation
          </Button>
        )
      ) : null}
    </div>
  );
}
