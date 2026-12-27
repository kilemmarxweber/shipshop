"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { button, card, field, primary, when } from "@/components/supervision/ui";

type View = {
  canComplain: boolean;
  reasons: { value: string; label: string }[];
  complaints: { id: string; reasonLabel: string; statusLabel: string; resolution: string | null; createdAt: string }[];
  error?: string;
};

/** Côté client : signaler un problème de livraison, à tout moment de la course. */
export function ComplaintBlock({ orderId }: { orderId: string }) {
  const url = `/api/orders/${orderId}/complaints`;
  const [data, setData] = useState<View | null>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetchJson<View>(url, { credentials: "include" }).then(({ res, data: body }) => {
      if (res.ok) setData(body);
    });
  }, [url]);
  // Vendeur ou livreur : l'API refuse, le bloc ne s'affiche pas.
  if (!data || (!data.canComplain && !data.complaints.length)) return null;
  return (
    <section className={`${card} space-y-2`} aria-label="Problème de livraison">
      {data.complaints.map((row) => (
        <div key={row.id} className="text-xs">
          <p className="font-bold">{row.reasonLabel} · {row.statusLabel}</p>
          <p className="text-muted-foreground">Signalé le {when(row.createdAt)}{row.resolution ? ` · ${row.resolution}` : ""}</p>
        </div>
      ))}
      {data.canComplain && !open ? (
        <button type="button" className={`${button} w-full`} onClick={() => setOpen(true)}>Signaler un problème de livraison</button>
      ) : null}
      {open ? (
        <form
          className="space-y-2"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            const { res, data: body } = await fetchJson<View>(url, {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ reason, description }),
            });
            setBusy(false);
            if (!res.ok) return setError(body?.error ?? "Envoi impossible");
            setData(body);
            setOpen(false);
            setReason("");
            setDescription("");
            setError(null);
          }}
        >
          <select aria-label="Motif du problème" className={field} value={reason} onChange={(e) => setReason(e.target.value)} required>
            <option value="">Quel est le problème ?</option>
            {data.reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <textarea aria-label="Description du problème" className={field} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ce qui s'est passé" required minLength={10} maxLength={1000} />
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <button type="submit" className={primary} disabled={busy}>Envoyer le signalement</button>
          <button type="button" className={`${button} ml-2`} onClick={() => setOpen(false)}>Annuler</button>
        </form>
      ) : null}
    </section>
  );
}
