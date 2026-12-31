"use client";

import { Megaphone, UserRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

type Promoter = {
  id: string;
  status: "PENDING" | "ACCEPTED";
  createdAt: string;
  decidedAt: string | null;
  user: { id: string; name: string; image: string | null };
};

type Data = {
  shop: { id: string; name: string; slug: string };
  promoters: Promoter[];
};

type Decision = "ACCEPTED" | "REFUSED" | "REVOKED";

const DONE: Record<Decision, string> = {
  ACCEPTED: "peut présenter ton Business en live",
  REFUSED: "demande refusée",
  REVOKED: "ne présente plus ton Business",
};

async function fetchPromoters(shopId: string): Promise<{ data: Data } | { error: string }> {
  if (!shopId) return { error: "Business introuvable" };
  const { res, data } = await fetchJson<Data & { error?: string }>(
    `/api/shops/${encodeURIComponent(shopId)}/promoters`,
  );
  if (!res.ok || !data) return { error: data?.error ?? "Promoteurs indisponibles" };
  return { data };
}

/**
 * ShopCreator : promoteurs qui demandent à présenter le Business en live.
 * Accepter, refuser, ou retirer un accord (ses lives en cours s'arrêtent).
 * Droit « promo.manage » : le serveur refuse les autres. Même écran que l'app.
 */
function ShopPromotersInner() {
  usePageBack({ fallbackHref: "/shops" });
  const { data: session } = authClient.useSession();
  const shopId = useSearchParams().get("shopId") ?? "";
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  const apply = useCallback((result: Awaited<ReturnType<typeof fetchPromoters>>) => {
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setData(result.data);
  }, []);
  const load = useCallback(async () => apply(await fetchPromoters(shopId)), [apply, shopId]);

  useEffect(() => {
    if (!session?.user?.id) return;
    let alive = true;
    void fetchPromoters(shopId).then((result) => {
      if (alive) apply(result);
    });
    return () => {
      alive = false;
    };
  }, [session?.user?.id, shopId, apply]);

  async function decide(row: Promoter, decision: Decision) {
    if (!data || busy) return;
    if (decision === "REVOKED") {
      const sure = await confirm({
        title: `Retirer l’accord de ${row.user.name} ?`,
        description: "Ses lives en cours pour ton Business s’arrêtent. Ses liens de produits restent valables.",
        confirmLabel: "Retirer",
        cancelLabel: "Retour",
      });
      if (!sure) return;
    }
    setBusy(row.id);
    try {
      const { res, data: body } = await fetchJson<{ error?: string }>(
        `/api/shops/${data.shop.slug}/promoters/${row.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      );
      if (!res.ok) toast.error(body?.error ?? "Réponse non enregistrée");
      else toast.success(`${row.user.name} : ${DONE[decision]}`);
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }
  if (error) {
    return <p className="px-5 py-16 text-center text-sm text-muted-foreground">{error}</p>;
  }
  if (!data) return <PageLoader />;

  const pending = data.promoters.filter((row) => row.status === "PENDING");
  const accepted = data.promoters.filter((row) => row.status === "ACCEPTED");

  function rows(list: Promoter[]) {
    return (
      <section className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
        {list.map((row, index) => {
          const waiting = row.status === "PENDING";
          return (
            <div
              key={row.id}
              className={cn("flex items-start gap-3 px-3.5 py-3", index > 0 && "border-t border-[rgba(127,127,140,0.22)]")}
            >
              {row.user.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={row.user.image} alt="" className="size-10 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted">
                  <UserRound aria-hidden className="size-[18px] text-muted-foreground" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{row.user.name}</p>
                <p className="text-xs text-muted-foreground">
                  {waiting ? "Demande à présenter tes produits en live" : "Présente tes produits en live"}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {waiting ? (
                    <>
                      <Button
                        size="sm"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void decide(row, "ACCEPTED")}
                      >
                        Accepter
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void decide(row, "REFUSED")}
                      >
                        Refuser
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9 rounded-lg text-xs font-bold text-destructive"
                      disabled={busy != null}
                      onClick={() => void decide(row, "REVOKED")}
                    >
                      Retirer l’accord
                    </Button>
                  )}
                  {busy === row.id ? <span className="text-xs text-muted-foreground">…</span> : null}
                </div>
              </div>
            </div>
          );
        })}
      </section>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-xl space-y-3 px-4 pb-10 md:px-8">
      <div>
        <h1 className="flex items-center gap-2 font-heading text-2xl font-extrabold">
          <Megaphone aria-hidden className="size-6 text-primary" />
          Promoteurs en live
        </h1>
        <p className="text-[13px] text-muted-foreground">
          {data.shop.name} · un promoteur accepté peut présenter tes produits à commission dans son live. Il touche la
          commission que tu as fixée, à la remise du colis.
        </p>
      </div>

      <h2 className="text-base font-extrabold">Demandes{pending.length ? ` (${pending.length})` : ""}</h2>
      {pending.length ? rows(pending) : <p className="text-xs text-muted-foreground">Aucune demande en attente.</p>}

      <h2 className="text-base font-extrabold">Acceptés</h2>
      {accepted.length ? (
        rows(accepted)
      ) : (
        <p className="text-xs text-muted-foreground">
          Personne pour l’instant. Les liens de produits partagés, eux, ne demandent pas d’accord.
        </p>
      )}
      <ConfirmDialog />
    </div>
  );
}

export default function ShopPromotersPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ShopPromotersInner />
    </Suspense>
  );
}
