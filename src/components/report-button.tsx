"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { authClient } from "@/lib/auth-client";
import { REPORT_REASONS, type ReportTarget } from "@/lib/content-reports-shared";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

const TITLES: Partial<Record<ReportTarget, string>> = {
  PRODUCT: "Signaler ce produit",
  SHOP: "Signaler cette boutique",
  USER: "Signaler ce compte",
  STORY: "Signaler cette story",
  LIVE: "Signaler ce live",
  COMMENT: "Signaler ce commentaire",
  MESSAGE: "Signaler ce message",
  CONVERSATION: "Signaler cette conversation",
  WANTED: "Signaler cette demande",
  EVENT: "Signaler cet événement",
};

/**
 * Bouton « Signaler » : choix du motif + précisions, envoyé à la file de
 * modération (/shops/admin/moderation).
 */
export function ReportButton({
  targetType,
  targetId,
  className,
  compact = true,
}: {
  targetType: ReportTarget;
  targetId: string;
  className?: string;
  /** Icône seule (true) ou icône + texte. */
  compact?: boolean;
}) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);

  function start() {
    if (!session) {
      const next = typeof window !== "undefined" ? window.location.pathname : "/";
      router.push(`/auth/login?next=${encodeURIComponent(next)}`);
      return;
    }
    setReason(null);
    setDetails("");
    setOpen(true);
  }

  async function send() {
    if (!reason) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>("/api/content-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetType,
        targetId,
        reason,
        details: details.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Signalement impossible");
      return;
    }
    setOpen(false);
    toast.success("Merci, ton signalement a été envoyé à l'équipe Kwetu Shop.");
  }

  return (
    <>
      <button
        type="button"
        onClick={start}
        className={cn(
          compact
            ? "grid size-8 cursor-pointer place-items-center rounded-full border border-border bg-muted/40 transition hover:scale-105 active:scale-95"
            : "inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-destructive",
          className,
        )}
        aria-label={TITLES[targetType] ?? "Signaler"}
        title={TITLES[targetType] ?? "Signaler"}
      >
        <Flag className={compact ? "size-3.5" : "size-3.5"} />
        {compact ? null : <span>Signaler</span>}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{TITLES[targetType] ?? "Signaler"}</DialogTitle>
            <DialogDescription>
              Ton signalement est confidentiel : la personne signalée ne voit pas qui
              l&apos;a envoyé. En cas de danger immédiat, contacte aussi les autorités.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5" role="radiogroup" aria-label="Motif">
            {REPORT_REASONS.map((r) => (
              <button
                key={r.code}
                type="button"
                role="radio"
                aria-checked={reason === r.code}
                onClick={() => setReason(r.code)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition",
                  reason === r.code
                    ? "border-destructive/60 bg-destructive/10"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <span
                  className={cn(
                    "size-3.5 shrink-0 rounded-full border",
                    reason === r.code
                      ? "border-destructive bg-destructive"
                      : "border-muted-foreground/50",
                  )}
                />
                {r.label}
              </button>
            ))}
          </div>
          <Textarea
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, 1000))}
            placeholder="Précisions (facultatif) : ce qui s'est passé, numéro de commande…"
            rows={3}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => void send()}
              disabled={busy || !reason}
            >
              {busy ? "Envoi…" : "Envoyer le signalement"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
