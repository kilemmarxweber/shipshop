"use client";

/** Lien reçu par e-mail : annuler une demande de nouveau code PIN, sans se connecter. */
import { PageLoader } from "@/components/page-loader";
import { Button, buttonVariants } from "@/components/ui/button";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { AlertCircle, KeyRound, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Answer = { pendingResetAt?: string | null; reviewPending?: boolean; error?: string };
/** `at` : null si la demande attend d'abord la validation d'un admin. */
type View = { kind: "pending"; at: string | null } | { kind: "kept" | "expired" | "offline" };

const activeAt = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export default function PinResetCancelPage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/wallet/pin/reset/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<Answer>(path, { cache: "no-store" });
    if (res.ok) {
      const waiting = data?.reviewPending || data?.pendingResetAt;
      setView(waiting ? { kind: "pending", at: data?.reviewPending ? null : data!.pendingResetAt! } : { kind: "kept" });
    } else setView({ kind: res.status === 410 ? "expired" : "offline" });
  }, [path]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function cancel() {
    if (!(await askConfirm({ title: "Annuler la demande ?", description: "Le nouveau code ne sera pas activé : ton code actuel reste valable.", confirmLabel: "Annuler la demande" }))) return;
    setBusy(true);
    const { res, data } = await fetchJson<Answer>(path, { method: "DELETE" });
    setBusy(false);
    if (res.ok) setView({ kind: "kept" });
    else if (res.status === 410) setView({ kind: "expired" });
    else toast.error(data?.error ?? "Annulation impossible, réessaie.");
  }

  if (!view) return <PageLoader />;
  const Icon = view.kind === "kept" ? ShieldCheck : view.kind === "pending" ? KeyRound : AlertCircle;
  return (
    <div className="mx-auto grid max-w-lg px-4 py-6">
      <div className="flex flex-col items-center gap-3 rounded-3xl border border-border bg-card p-6 text-center">
        <Icon className="size-9" aria-hidden />
        <h1 className="text-lg font-extrabold">
          {view.kind === "pending"
            ? "Annuler le nouveau code PIN ?"
            : view.kind === "kept"
              ? "Demande annulée"
              : view.kind === "expired"
                ? "Ce lien n’est plus valable"
                : "Chargement impossible"}
        </h1>
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {view.kind === "pending"
            ? `${view.at ? `Un nouveau code PIN sera actif le ${activeAt(view.at)}.` : "Un nouveau code PIN attend la validation de l’équipe Kuetu Shop."} Si tu n’as rien demandé, annule : ton code actuel reste valable.`
            : view.kind === "kept"
              ? "Ton code PIN actuel reste valable. Si tu n’avais rien demandé, change aussi ton mot de passe."
              : view.kind === "expired"
                ? "La demande est déjà terminée, ou une demande plus récente l’a remplacée. Si tu n’as rien demandé, change ton mot de passe."
                : "Vérifie ta connexion, puis réessaie."}
        </p>
        {view.kind === "pending" ? (
          <Button className="w-full" disabled={busy} onClick={() => void cancel()}>
            {busy ? "Annulation…" : "Annuler la demande"}
          </Button>
        ) : view.kind === "offline" ? (
          <Button className="w-full" onClick={() => void load()}>Réessayer</Button>
        ) : (
          <Link href="/auth/forgot-password" className={buttonVariants({ className: "w-full" })}>
            Changer mon mot de passe
          </Link>
        )}
        <Link href="/" className="text-sm font-bold text-primary">
          {view.kind === "pending" ? "C’est bien moi, garder la demande" : "Retour à l’accueil"}
        </Link>
      </div>
    </div>
  );
}
