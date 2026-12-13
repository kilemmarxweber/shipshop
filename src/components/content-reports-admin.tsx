"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Flag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

type Report = {
  id: string;
  targetType: string;
  targetTypeLabel: string;
  targetId: string;
  reasonLabel: string;
  urgent: boolean;
  details: string | null;
  label: string;
  excerpt: string | null;
  href: string | null;
  sameTargetOpen: number;
  reporter: { id: string; name: string };
  targetUser: { id: string; name: string; disabled: boolean } | null;
  status: string;
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

type Action = "dismiss" | "resolve" | "hide_product" | "remove_content" | "suspend_user";

const CONFIRM: Record<Action, { title: string; description: string; label: string }> = {
  dismiss: {
    title: "Classer sans suite ?",
    description: "Tous les signalements ouverts sur ce contenu seront fermés.",
    label: "Classer",
  },
  resolve: {
    title: "Marquer comme traité ?",
    description: "À utiliser quand tu as déjà agi ailleurs (avertissement, correction…).",
    label: "Marquer traité",
  },
  hide_product: {
    title: "Masquer ce produit ?",
    description: "Le produit passe en « Archivé » : il disparaît du fil et de la boutique.",
    label: "Masquer",
  },
  remove_content: {
    title: "Supprimer ce contenu ?",
    description: "La story, le commentaire ou le message de live est supprimé définitivement.",
    label: "Supprimer",
  },
  suspend_user: {
    title: "Suspendre le compte ?",
    description:
      "Sessions fermées, boutiques fermées et produits masqués. Réactivation possible plus bas, dans « Comptes désactivés ».",
    label: "Suspendre",
  },
};

const REMOVABLE = new Set(["STORY", "COMMENT", "LIVE_CHAT"]);

function when(iso: string) {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** File « Signalements » (owner / admin plateforme). */
export function ContentReportsAdmin({ onChanged }: { onChanged?: () => void }) {
  const [tab, setTab] = useState<"open" | "closed">("open");
  const [reports, setReports] = useState<Report[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  // Relecture après chaque action (incrémenté dans act()).
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    void fetchJson<{ reports?: Report[]; error?: string }>(
      `/api/admin/reports?status=${tab}`,
    ).then(({ res, data }) => {
      if (!alive) return;
      if (!res.ok) toast.error(data?.error ?? "Signalements indisponibles");
      setReports(res.ok ? (data?.reports ?? []) : []);
    });
    return () => {
      alive = false;
    };
  }, [tab, version]);

  function switchTab(next: "open" | "closed") {
    if (next === tab) return;
    setReports(null);
    setTab(next);
  }

  async function act(report: Report, action: Action) {
    const copy = CONFIRM[action];
    const ok = await confirm({
      title: copy.title,
      description: copy.description,
      confirmLabel: copy.label,
    });
    if (!ok) return;
    setBusyId(report.id);
    const { res, data } = await fetchJson<{ error?: string; closed?: number }>(
      "/api/admin/reports",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: report.id, action }),
      },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return;
    }
    toast.success(
      data?.closed && data.closed > 1
        ? `${data.closed} signalements fermés`
        : "Signalement fermé",
    );
    setVersion((v) => v + 1);
    if (action === "suspend_user") onChanged?.();
  }

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 font-heading text-sm font-bold">
          <Flag className="size-4 text-destructive" />
          Signalements
        </h2>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant={tab === "open" ? "default" : "outline"}
            onClick={() => switchTab("open")}
          >
            À traiter
          </Button>
          <Button
            size="sm"
            variant={tab === "closed" ? "default" : "outline"}
            onClick={() => switchTab("closed")}
          >
            Historique
          </Button>
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Envoyés avec le bouton « Signaler » de l&apos;app et du site. Les motifs graves
        (mineurs, contenu sexuel, violence) remontent en premier.
      </p>

      {reports === null ? (
        <p className="mt-3 text-xs text-muted-foreground">Chargement…</p>
      ) : reports.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {tab === "open" ? "Aucun signalement en attente." : "Aucun signalement traité."}
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {reports.map((r) => (
            <li
              key={r.id}
              className={cn(
                "rounded-2xl border border-border bg-surface p-3",
                r.urgent && r.status === "OPEN" && "border-destructive/50 bg-destructive/5",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {r.targetTypeLabel} · {when(r.createdAt)}
                    {r.sameTargetOpen > 1 ? ` · ${r.sameTargetOpen} signalements` : ""}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold">
                    {r.href ? (
                      <Link href={r.href} target="_blank" className="hover:underline">
                        {r.label}
                      </Link>
                    ) : (
                      r.label
                    )}
                  </p>
                  {r.excerpt ? (
                    <p className="mt-1 line-clamp-3 rounded-lg bg-surface-2 px-2 py-1 text-xs">
                      « {r.excerpt} »
                    </p>
                  ) : null}
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    r.urgent
                      ? "bg-destructive/15 text-destructive"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {r.reasonLabel}
                </span>
              </div>
              {r.details ? (
                <p className="mt-2 text-xs text-muted-foreground">Précisions : {r.details}</p>
              ) : null}
              <p className="mt-1 text-[11px] text-muted-foreground">
                Signalé par {r.reporter.name}
                {r.targetUser
                  ? ` · compte visé : ${r.targetUser.name}${r.targetUser.disabled ? " (suspendu)" : ""}`
                  : ""}
              </p>
              {r.status === "OPEN" ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {r.targetType === "PRODUCT" ? (
                    <Button
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => void act(r, "hide_product")}
                    >
                      Masquer le produit
                    </Button>
                  ) : null}
                  {REMOVABLE.has(r.targetType) ? (
                    <Button
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => void act(r, "remove_content")}
                    >
                      Supprimer le contenu
                    </Button>
                  ) : null}
                  {r.targetUser && !r.targetUser.disabled ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyId === r.id}
                      onClick={() => void act(r, "suspend_user")}
                    >
                      Suspendre le compte
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === r.id}
                    onClick={() => void act(r, "resolve")}
                  >
                    Marquer traité
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === r.id}
                    onClick={() => void act(r, "dismiss")}
                  >
                    Classer sans suite
                  </Button>
                </div>
              ) : (
                <p className="mt-2 text-[11px] font-semibold text-trust">
                  {r.resolution ?? r.status}
                  {r.resolvedAt ? ` · ${when(r.resolvedAt)}` : ""}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog />
    </section>
  );
}
