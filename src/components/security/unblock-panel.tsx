"use client";

import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Account = {
  userId: string;
  name: string;
  phone: string | null;
  email: string | null;
  accountSince: string;
  loginLockedUntil: string | null;
  pin: { disabled: boolean; lockedUntil: string | null; frozen: boolean; newPinAt: string | null } | null;
  self: boolean;
};
type Action = "pin" | "login" | "activate_pin";

const ENDPOINT = "/api/admin/security/unblock";
const LABELS: Record<Action, string> = {
  pin: "Débloquer le code PIN",
  login: "Débloquer la connexion",
  activate_pin: "Activer le nouveau code",
};
const date = (value: string) => new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function pinLine({ pin }: Account) {
  if (!pin) return "Code PIN : aucun";
  const state = pin.disabled
    ? "désactivé après trop d'essais"
    : pin.lockedUntil
      ? `bloqué jusqu'au ${date(pin.lockedUntil)}`
      : "pas bloqué";
  const next = pin.newPinAt ? ` · nouveau code actif le ${date(pin.newPinAt)}` : "";
  return `Code PIN : ${state}${next}${pin.frozen ? " · portefeuille gelé par son titulaire" : ""}`;
}

export function UnblockPanel() {
  const [blocked, setBlocked] = useState<Account[] | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Account | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Dernière recherche lancée, relue après chaque déblocage.
  const searched = useRef("");
  const { confirm, ConfirmDialog } = useConfirmDialog();

  async function loadBlocked() {
    const { res, data } = await fetchJson<{ blocked?: Account[] }>(ENDPOINT);
    if (res.ok) setBlocked(data?.blocked ?? []);
  }

  useEffect(() => {
    void loadBlocked();
  }, []);

  async function search(value: string) {
    searched.current = value.trim();
    if (!value.trim()) return setFound(null);
    const { res, data } = await fetchJson<{ account?: Account; error?: string }>(
      `${ENDPOINT}?q=${encodeURIComponent(value.trim())}`,
    );
    setFound(res.ok ? (data?.account ?? null) : null);
    if (!res.ok) toast.error(data?.error ?? "Recherche impossible");
  }

  async function run(account: Account, action: Action) {
    const reason = reasons[account.userId]?.trim() ?? "";
    if (reason.length < 3) {
      toast.error("Note d'abord comment tu as vérifié (motif)");
      return;
    }
    const ok = await confirm({
      title: `${LABELS[action]} ?`,
      description: `As-tu joint ${account.name} et vérifié que c'est bien le titulaire ? Cette action est enregistrée à ton nom.`,
      confirmLabel: "Oui, continuer",
    });
    if (!ok) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, userId: account.userId, reason }),
    });
    setBusy(false);
    if (!res.ok) toast.error(data?.error ?? "Déblocage impossible");
    else {
      toast.success("C'est fait, le titulaire est prévenu");
      setReasons((all) => ({ ...all, [account.userId]: "" }));
    }
    await loadBlocked();
    if (searched.current) await search(searched.current);
  }

  function card(account: Account) {
    const actions: Action[] = [
      ...(account.pin?.disabled || account.pin?.lockedUntil ? (["pin"] as const) : []),
      ...(account.loginLockedUntil ? (["login"] as const) : []),
      ...(account.pin?.newPinAt ? (["activate_pin"] as const) : []),
    ];
    return (
      <li key={account.userId} className="rounded-2xl border border-border bg-surface p-3">
        <p className="text-sm font-semibold text-foreground">{account.name}</p>
        <p className="mt-1 break-all text-xs text-muted-foreground">
          {[account.phone, account.email].filter(Boolean).join(" · ") || "aucune coordonnée"} · compte ouvert le{" "}
          {new Date(account.accountSince).toLocaleDateString("fr-FR")}
        </p>
        <p className="text-xs text-foreground">{pinLine(account)}</p>
        <p className="text-xs text-foreground">
          Connexion : {account.loginLockedUntil ? `bloquée jusqu'au ${date(account.loginLockedUntil)}` : "pas bloquée"}
        </p>
        {!actions.length ? (
          <p className="mt-2 text-xs text-muted-foreground">Rien à débloquer sur ce compte.</p>
        ) : account.self ? (
          <p className="mt-2 text-xs text-muted-foreground">C&apos;est ton compte : un autre admin doit le débloquer.</p>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              aria-label={`Motif pour ${account.name}`}
              placeholder="Motif : comment as-tu vérifié ?"
              maxLength={280}
              className="min-w-48 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground"
              value={reasons[account.userId] ?? ""}
              onChange={(e) => setReasons((all) => ({ ...all, [account.userId]: e.target.value }))}
            />
            {actions.map((action) => (
              <Button key={action} size="sm" disabled={busy} onClick={() => void run(account, action)}>
                {LABELS[action]}
              </Button>
            ))}
          </div>
        )}
      </li>
    );
  }

  return (
    <section>
      <h2 className="mt-6 font-heading text-sm font-bold">Comptes bloqués</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Trop d&apos;essais de code PIN ou de mot de passe. Appelle le numéro du compte avant de débloquer.
      </p>
      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void search(query);
        }}
      >
        <input
          aria-label="Numéro ou e-mail du compte"
          placeholder="Numéro ou e-mail de la personne qui contacte le support"
          className="min-w-56 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" size="sm" variant="outline">
          Chercher
        </Button>
      </form>
      {found ? <ul className="mt-2 space-y-2">{card(found)}</ul> : null}
      {blocked === null ? null : blocked.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Aucun code PIN bloqué.</p>
      ) : (
        <ul className="mt-2 space-y-2">{blocked.filter((row) => row.userId !== found?.userId).map(card)}</ul>
      )}
      <ConfirmDialog />
    </section>
  );
}
