"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { Answer } from "@/components/supervision/admin-panel";
import { card, when } from "@/components/supervision/ui";

type Action = {
  id: string; kindLabel: string; reason: string; at: string; orderId: string | null;
  response: string | null; contest: string | null; contestDecision: string | null;
  awaitingResponse: boolean; canContest: boolean;
};
type View = { actions?: Action[]; role?: string; error?: string };

/** Ce que Kwetu Shop demande ou reproche à la société, avec ses réponses. */
export function PartnerSupervision({ companyId }: { companyId: string }) {
  const url = `/api/partners/${companyId}/supervision`;
  const [data, setData] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      fetchJson<View>(url, { credentials: "include" }).then(({ res, data: body }) => {
        if (res.ok) setData(body);
        else setError(body?.error ?? "Chargement impossible");
      }),
    [url],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function send(id: string, mode: "respond" | "contest", text: string) {
    setBusy(true);
    const { res, data: body } = await fetchJson<View>(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, mode, text }),
    });
    setBusy(false);
    setError(res.ok ? null : (body?.error ?? "Envoi impossible"));
    if (res.ok) setData(body);
  }
  return (
    <div className="space-y-2">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!data && !error ? <p className="text-sm text-muted-foreground">Chargement…</p> : null}
      {data?.actions?.length === 0 ? <p className="text-sm text-muted-foreground">Aucune demande ni sanction.</p> : null}
      {data?.actions?.map((row) => (
        <div key={row.id} className={card}>
          <p className="text-sm font-bold">{row.kindLabel}</p>
          <p className="text-xs text-muted-foreground">{when(row.at)}{row.orderId ? ` · commande ${row.orderId.slice(-8).toUpperCase()}` : ""}</p>
          <p className="mt-1 text-xs">{row.reason}</p>
          {row.response ? <p className="mt-1 text-xs">Votre réponse : {row.response}</p> : null}
          {row.contest ? <p className="mt-1 text-xs">Votre contestation : {row.contest}</p> : null}
          {row.contestDecision ? <p className="text-xs">Décision de Kwetu Shop : {row.contestDecision}</p> : null}
          {data.role === "partner" && row.awaitingResponse ? <Answer label="Répondre" busy={busy} onSend={(text) => send(row.id, "respond", text)} /> : null}
          {data.role === "partner" && row.canContest ? <Answer label="Contester" busy={busy} onSend={(text) => send(row.id, "contest", text)} /> : null}
        </div>
      ))}
    </div>
  );
}
