"use client";

import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type Contact = { phone: string | null; email: string | null };
type Status = "blocked" | "held" | "released_by_admin" | "released" | "no_pin";
type Item = {
  userId: string;
  name: string;
  accountCreatedAt: string;
  current: Contact;
  change: { at: string; before: Contact; after: Contact; proof: string };
  changes30d: number;
  alerts7d: number;
  status: Status;
  holdUntil: string | null;
  decision: { at: string; blocked: boolean; actorName: string; reason: string } | null;
  self: boolean;
};

const ENDPOINT = "/api/admin/security/contact-changes";
const PROOFS: Record<string, string> = {
  password: "mot de passe correct",
  code: "code reçu sur l'ancien contact",
  email_code: "code reçu sur le nouvel e-mail",
  admin: "demande validée par un admin",
  none: "premier contact, sans preuve",
};
const date = (value: string) => new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** E-mails techniques (compte par numéro ou réseau social) : sans intérêt ici. */
const shown = (value: string | null) => (value && !value.endsWith(".invalid") ? value : "—");

function statusLabel(item: Item) {
  if (item.status === "blocked") return "Bloqué : attend une autorisation";
  if (item.status === "held") return `Suspendu, libéré seul le ${date(item.holdUntil!)}`;
  if (item.status === "released_by_admin") return "Autorisé par un admin";
  if (item.status === "released") return "Délai passé : libéré";
  return "Pas de code PIN : rien n'est suspendu";
}

export function ContactChangesPanel() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [hours, setHours] = useState("");
  const [savedHours, setSavedHours] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  async function load() {
    const { res, data } = await fetchJson<{ items?: Item[]; holdHours?: number; error?: string }>(ENDPOINT);
    if (!res.ok) {
      toast.error(data?.error ?? "Chargement des changements de contact impossible");
      return;
    }
    setItems(data?.items ?? []);
    setHours(String(data?.holdHours ?? 24));
    setSavedHours(String(data?.holdHours ?? 24));
  }

  useEffect(() => {
    void load();
  }, []);

  async function send(key: string, body: object, done: string) {
    setBusy(key);
    const { res, data } = await fetchJson<{ error?: string }>(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return false;
    }
    toast.success(done);
    await load();
    return true;
  }

  async function decide(item: Item, action: "release" | "block") {
    const reason = reasons[item.userId]?.trim() ?? "";
    if (reason.length < 3) {
      toast.error("Note d'abord comment tu as vérifié (motif)");
      return;
    }
    const release = action === "release";
    const ok = await confirm({
      title: release ? `Autoriser ${item.name} ?` : `Maintenir ${item.name} bloqué ?`,
      description: release
        ? "Les retraits et transferts reprennent tout de suite. Autorise seulement si c'est bien le titulaire."
        : "Plus de libération automatique : les retraits et transferts restent suspendus jusqu'à ton autorisation.",
      confirmLabel: release ? "Autoriser" : "Bloquer",
    });
    if (!ok) return;
    const done = await send(
      item.userId,
      { action, userId: item.userId, reason },
      release ? "Accès autorisé" : "Compte bloqué",
    );
    if (done) setReasons((all) => ({ ...all, [item.userId]: "" }));
  }

  return (
    <section>
      <h2 className="mt-8 font-heading text-sm font-bold">Changements de numéro ou d&apos;e-mail (30 j)</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Les retraits et transferts reprennent seuls après le délai. Avant d&apos;autoriser plus tôt, joins la personne sur
        son ancien contact.
      </p>
      <form
        className="mt-2 flex flex-wrap items-center gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          void send("delay", { action: "set_delay", hours: Number(hours) }, "Délai enregistré");
        }}
      >
        <label htmlFor="hold-hours" className="text-muted-foreground">
          Libération automatique après (heures)
        </label>
        <input
          id="hold-hours"
          type="number"
          min={1}
          max={168}
          className="w-20 rounded-lg border border-border bg-background px-2 py-1 text-sm text-foreground"
          value={hours}
          onChange={(e) => setHours(e.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy === "delay" || hours === savedHours}>
          Enregistrer
        </Button>
        <span className="text-muted-foreground">Vaut pour les prochains changements.</span>
      </form>

      {items === null ? (
        <p className="mt-2 text-xs text-muted-foreground">Chargement…</p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Aucun changement récent.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((item) => (
            <li
              key={item.userId}
              className={cn(
                "rounded-2xl border border-border bg-surface p-3",
                item.status === "held" && "border-amber-500/40",
                item.status === "blocked" && "border-destructive/40",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm font-semibold text-foreground">{item.name}</p>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold uppercase">
                  {statusLabel(item)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {date(item.change.at)} · {PROOFS[item.change.proof] ?? item.change.proof} · compte créé le{" "}
                {date(item.accountCreatedAt)}
              </p>
              <div className="mt-1 text-xs text-foreground">
                {(["phone", "email"] as const).map((field) =>
                  item.change.before[field] !== item.change.after[field] ? (
                    <p key={field} className="break-all">
                      {field === "phone" ? "Numéro" : "E-mail"} : {shown(item.change.before[field])} →{" "}
                      <strong>{shown(item.change.after[field])}</strong>
                    </p>
                  ) : null,
                )}
              </div>
              {item.changes30d > 1 || item.alerts7d > 0 ? (
                <p className="mt-1 text-[11px] font-semibold text-destructive">
                  {[
                    item.changes30d > 1 ? `${item.changes30d} changements en 30 jours` : null,
                    item.alerts7d > 0 ? `${item.alerts7d} essai(s) refusé(s) en 7 jours` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
              {item.decision ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {item.decision.blocked ? "Bloqué" : "Autorisé"} par {item.decision.actorName} le{" "}
                  {date(item.decision.at)} : {item.decision.reason}
                </p>
              ) : null}
              {item.status !== "no_pin" && item.self ? (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  C&apos;est ton compte : un autre admin doit décider.
                </p>
              ) : null}
              {item.status !== "no_pin" && !item.self ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    aria-label={`Motif pour ${item.name}`}
                    placeholder="Motif : comment as-tu vérifié ?"
                    maxLength={280}
                    className="min-w-48 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                    value={reasons[item.userId] ?? ""}
                    onChange={(e) => setReasons((all) => ({ ...all, [item.userId]: e.target.value }))}
                  />
                  {item.status === "held" || item.status === "blocked" ? (
                    <Button size="sm" disabled={busy === item.userId} onClick={() => decide(item, "release")}>
                      Autoriser
                    </Button>
                  ) : null}
                  {item.status !== "blocked" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === item.userId}
                      onClick={() => decide(item, "block")}
                    >
                      Maintenir bloqué
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog />
    </section>
  );
}
