"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageLoader } from "@/components/page-loader";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { AssignTypePanel } from "./assign-type-panel";

type AdminType = {
  id: string;
  sector: string;
  label: string;
  isActive: boolean;
  requiresVerification: boolean;
  shopCount: number;
  productCount: number;
};

type Payload = {
  sectors?: { id: string; label: string }[];
  types?: AdminType[];
  untypedShops?: number;
  error?: string;
};

const count = (value: number, one: string, many: string) => `${value} ${value > 1 ? many : one}`;

type View = { status: "loading" | "forbidden" | "error" } | { status: "ready"; data: Payload; waiting: number };

/** Les types et le nombre de dossiers à vérifier (le lien de la notification arrive ici). */
async function readTypes(): Promise<View> {
  try {
    const [list, pending] = await Promise.all([
      fetchJson<Payload>("/api/admin/business-types"),
      fetchJson<{ shops?: unknown[] }>("/api/admin/business-verifications?status=PENDING"),
    ]);
    if (list.res.status === 403) return { status: "forbidden" };
    if (!list.res.ok || !list.data) return { status: "error" };
    return { status: "ready", data: list.data, waiting: pending.data?.shops?.length ?? 0 };
  } catch {
    return { status: "error" };
  }
}

export default function AdminBusinessTypesPage() {
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;
  const [view, setView] = useState<View>({ status: "loading" });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void readTypes().then((next) => {
      if (alive) setView(next);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  async function toggle(type: AdminType) {
    if (type.isActive) {
      const sure = await confirm({
        title: `Désactiver « ${type.label} » ?`,
        description: `${count(type.shopCount, "Business", "Business")} et ${count(type.productCount, "article en vente", "articles en vente")} ne seront plus visibles ni achetables. Les commandes en cours continuent. Tout revient à la réactivation.`,
        confirmLabel: "Désactiver",
      });
      if (!sure) return;
    }
    setBusyId(type.id);
    try {
      const { res, data: answer } = await fetchJson<{ error?: string }>(`/api/admin/business-types/${type.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !type.isActive }),
      });
      if (!res.ok) return void toast.error(answer?.error ?? "Modification impossible");
      toast.success(type.isActive ? "Type désactivé" : "Type réactivé");
      setView(await readTypes());
    } catch {
      toast.error("Modification impossible. Vérifiez votre réseau.");
    } finally {
      setBusyId(null);
    }
  }

  if (!isPending && !session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }
  if (view.status === "loading") return <PageLoader label="Types de Business" />;
  if (view.status !== "ready") {
    return (
      <div className="px-5 py-16 text-center text-sm text-muted-foreground">
        {view.status === "forbidden"
          ? "Réservé à l’owner ou à un admin Kuetu Shop."
          : "Liste indisponible. Rechargez la page."}
      </div>
    );
  }

  const { data, waiting } = view;
  const types = data.types ?? [];
  const untyped = data.untypedShops ?? 0;
  const off = types.filter((type) => !type.isActive).length;

  return (
    <div className="px-4 pb-8 pt-2 md:px-8">
      <h1 className="font-heading text-lg font-bold">Types de Business</h1>
      <p className="mt-1 text-xs text-muted-foreground">
        Un type désactivé n’est plus proposé aux vendeurs ; ses Business et leurs articles disparaissent pour les
        acheteurs. Les commandes en cours continuent.
      </p>
      <p className="mt-2 text-xs font-semibold">
        {count(types.length - off, "type actif", "types actifs")} · {count(off, "désactivé", "désactivés")}
      </p>
      {untyped > 0 ? (
        <p className="mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          {count(untyped, "Business sans type", "Business sans type")} (créés avant les types) : aucun interrupteur ne les
          masque.
        </p>
      ) : null}
      <button
        type="button"
        aria-expanded={assigning}
        onClick={() => setAssigning(!assigning)}
        className="mt-3 text-xs font-semibold text-primary"
      >
        {assigning ? "Fermer l’attribution" : "Attribuer un type aux Business"}
      </button>
      {assigning ? (
        <AssignTypePanel
          types={types}
          sectors={data.sectors ?? []}
          confirm={confirm}
          onChanged={async () => setView(await readTypes())}
        />
      ) : null}
      {waiting > 0 ? (
        <p className="mt-3 rounded-2xl border border-border bg-surface p-3 text-xs">
          {count(waiting, "dossier à vérifier", "dossiers à vérifier")} : dans l’application, Paramètres → Types de
          Business.
        </p>
      ) : null}

      {(data.sectors ?? []).map((sector) => {
        const rows = types.filter((type) => type.sector === sector.id);
        if (!rows.length) return null;
        return (
          <section key={sector.id} className="mt-6">
            <h2 className="font-heading text-sm font-bold">{sector.label}</h2>
            <ul className="mt-2 space-y-2">
              {rows.map((type) => (
                <li
                  key={type.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3"
                >
                  <div className={cn("min-w-0", !type.isActive && "opacity-60")}>
                    <p className="text-sm font-semibold">{type.label}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {count(type.shopCount, "Business", "Business")} ·{" "}
                      {count(type.productCount, "article en vente", "articles en vente")}
                      {type.isActive ? "" : " · Désactivé"}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={type.isActive}
                    aria-label={`Type ${type.label} activé`}
                    disabled={busyId === type.id}
                    onClick={() => void toggle(type)}
                    className={cn(
                      "relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50",
                      type.isActive ? "bg-primary" : "bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute left-1 top-1 size-5 rounded-full bg-white shadow transition-transform",
                        type.isActive && "translate-x-5",
                      )}
                    />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <ConfirmDialog />
    </div>
  );
}
