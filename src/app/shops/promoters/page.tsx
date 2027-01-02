"use client";

import { Megaphone, Minus, Plus, UserRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { authClient } from "@/lib/auth-client";
import { percentLabel } from "@/lib/creator/creator";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";

type Promoter = {
  id: string;
  status: "PENDING" | "ACCEPTED";
  /** Part convenue sur ses ventes (null : le taux de chaque article). */
  liveCommissionBps: number | null;
  createdAt: string;
  decidedAt: string | null;
  user: { id: string; name: string; image: string | null };
};

type Data = {
  shop: {
    id: string;
    name: string;
    slug: string;
    /** Part sur les articles en promotion (null : pas encore fixée). */
    promoBps: number | null;
  };
  promoters: Promoter[];
};

type Decision = "ACCEPTED" | "REFUSED" | "REVOKED";

/** Parts proposées au départ, en % : plus bas sur un prix déjà réduit. */
const SUGGESTED = 10;
const SUGGESTED_PROMO = 5;

const DONE: Record<Exclude<Decision, "ACCEPTED">, string> = {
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

/** « − 10 % + », de 1 en 1. */
function PercentStepper({
  value,
  min,
  label,
  disabled,
  onChange,
}: {
  value: number;
  min: number;
  label: string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const step = (by: number) => onChange(Math.min(50, Math.max(min, value + by)));
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-lg border border-[rgba(127,127,140,0.35)]">
      <Button size="icon" variant="ghost" className="size-9 rounded-lg" aria-label="Baisser" disabled={disabled || value <= min} onClick={() => step(-1)}>
        <Minus className="size-4" />
      </Button>
      <span aria-live="polite" className="min-w-14 text-center text-sm font-extrabold tabular-nums">
        {percentLabel(value * 100)}
      </span>
      <Button size="icon" variant="ghost" className="size-9 rounded-lg" aria-label="Augmenter" disabled={disabled || value >= 50} onClick={() => step(1)}>
        <Plus className="size-4" />
      </Button>
    </div>
  );
}

/**
 * ShopCreator : promoteurs qui demandent à présenter le Business en live.
 * Accepter avec sa part sur tous les articles, la modifier, refuser, ou retirer un
 * accord (ses lives en cours s'arrêtent). Un taux à part, le même pour tous, sur les
 * articles en promotion. Ces parts valent en live et par lien.
 * Droit « promo.manage » : le serveur refuse les autres. Même écran que l'app.
 */
function ShopPromotersInner() {
  usePageBack({ fallbackHref: "/shops" });
  const { data: session } = authClient.useSession();
  const shopId = useSearchParams().get("shopId") ?? "";
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Part choisie pour chaque promoteur, en %, avant l'envoi. */
  const [rates, setRates] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<string | null>(null);
  /** Taux des promotions en cours de réglage ; undefined : pas touché. */
  const [promoDraft, setPromoDraft] = useState<number | undefined>(undefined);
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

  const resetRate = (id: string) => setRates((now) => Object.fromEntries(Object.entries(now).filter(([key]) => key !== id)));
  const rateOf = (row: Promoter) => rates[row.id] ?? (row.liveCommissionBps ?? SUGGESTED * 100) / 100;
  const savedPromo = data?.shop.promoBps == null ? null : data.shop.promoBps / 100;
  const promoPercent = promoDraft ?? savedPromo ?? SUGGESTED_PROMO;
  const promoChanged = promoPercent !== savedPromo;
  const promoBps = Math.round(promoPercent * 100);

  async function savePromo() {
    if (!data || busy) return;
    setBusy("promo");
    try {
      const { res, data: body } = await fetchJson<{ error?: string }>(`/api/shops/${data.shop.slug}/promoters`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promoBps }),
      });
      if (!res.ok) {
        toast.error(body?.error ?? "Taux non enregistré");
        return;
      }
      toast.success(`Promotions : ${percentLabel(promoBps)} pour tous`);
      setPromoDraft(undefined);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function decide(row: Promoter, decision: Decision) {
    if (!data || busy) return;
    if (decision === "REVOKED") {
      const sure = await confirm({
        title: `Retirer l’accord de ${row.user.name} ?`,
        description: "Ses lives en cours pour ton Business s’arrêtent. Ses liens restent valables, au taux de chaque article.",
        confirmLabel: "Retirer",
        cancelLabel: "Retour",
      });
      if (!sure) return;
    }
    const commissionBps = decision === "ACCEPTED" ? Math.round(rateOf(row) * 100) : undefined;
    setBusy(row.id);
    try {
      const { res, data: body } = await fetchJson<{ error?: string }>(
        `/api/shops/${data.shop.slug}/promoters/${row.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision,
            commissionBps,
            // Accepter fixe les deux parts affichées.
            promoBps: row.status === "PENDING" && decision === "ACCEPTED" && promoChanged ? promoBps : undefined,
          }),
        },
      );
      if (!res.ok) toast.error(body?.error ?? "Réponse non enregistrée");
      else {
        toast.success(
          `${row.user.name} : ${decision === "ACCEPTED" ? `${percentLabel(commissionBps!)} par vente` : DONE[decision]}`,
        );
        setEditing(null);
        if (row.status === "PENDING" && decision === "ACCEPTED") setPromoDraft(undefined);
      }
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
                  {waiting
                    ? "Demande à présenter tes produits en live"
                    : row.liveCommissionBps == null
                      ? "Présente tes produits en live · taux de chaque article"
                      : `Présente tes produits en live · ${percentLabel(row.liveCommissionBps)} par vente`}
                </p>
                {waiting || editing === row.id ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold">Sa part sur tous tes articles</span>
                    <PercentStepper
                      value={rateOf(row)}
                      min={1}
                      label={`Part de ${row.user.name}`}
                      disabled={busy != null}
                      onChange={(value) => setRates((now) => ({ ...now, [row.id]: value }))}
                    />
                  </div>
                ) : null}
                {waiting ? (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Articles en promotion : {percentLabel(promoBps)}, réglé plus haut.
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {waiting ? (
                    <>
                      <Button
                        size="sm"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void decide(row, "ACCEPTED")}
                      >
                        Accepter à {percentLabel(rateOf(row) * 100)}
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
                  ) : editing === row.id ? (
                    <>
                      <Button
                        size="sm"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => void decide(row, "ACCEPTED")}
                      >
                        Enregistrer {percentLabel(rateOf(row) * 100)}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => {
                          setEditing(null);
                          resetRate(row.id);
                        }}
                      >
                        Annuler
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 rounded-lg text-xs font-bold"
                        disabled={busy != null}
                        onClick={() => setEditing(row.id)}
                      >
                        {row.liveCommissionBps == null ? "Fixer sa part" : "Modifier sa part"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 rounded-lg text-xs font-bold text-destructive"
                        disabled={busy != null}
                        onClick={() => void decide(row, "REVOKED")}
                      >
                        Retirer l’accord
                      </Button>
                    </>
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
          {data.shop.name} · tu fixes la part de chaque promoteur en l’acceptant, pour tous tes articles. Il la touche
          sur les ventes venues de ses lives et de ses liens, à la remise du colis. Un article à 0 % reste sans
          commission.
        </p>
      </div>

      <section className="space-y-2.5 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-3.5">
        <div>
          <h2 className="text-sm font-extrabold">Articles en promotion</h2>
          <p className="text-xs text-muted-foreground">
            Un taux à part sur tes articles à prix réduit, pour ne pas trop perdre. Le même pour tous, en live et par lien.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PercentStepper
            value={promoPercent}
            min={0}
            label="Part sur les articles en promotion"
            disabled={busy != null}
            onChange={setPromoDraft}
          />
          {promoPercent === 0 ? <span className="text-xs text-muted-foreground">Aucune part sur les promotions.</span> : null}
        </div>
        {savedPromo == null ? (
          <p className="text-xs text-muted-foreground">Pas encore fixé : la part habituelle s’applique.</p>
        ) : null}
        {promoChanged ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="h-9 rounded-lg text-xs font-bold" disabled={busy != null} onClick={() => void savePromo()}>
              Enregistrer {percentLabel(promoBps)}
            </Button>
            {promoDraft !== undefined ? (
              <Button
                size="sm"
                variant="outline"
                className="h-9 rounded-lg text-xs font-bold"
                disabled={busy != null}
                onClick={() => setPromoDraft(undefined)}
              >
                Annuler
              </Button>
            ) : null}
            {accepted.length ? <span className="text-xs text-muted-foreground">Tes promoteurs acceptés seront prévenus.</span> : null}
          </div>
        ) : null}
      </section>

      <h2 className="text-base font-extrabold">Demandes{pending.length ? ` (${pending.length})` : ""}</h2>
      {pending.length ? rows(pending) : <p className="text-xs text-muted-foreground">Aucune demande en attente.</p>}

      <h2 className="text-base font-extrabold">Acceptés</h2>
      {accepted.length ? (
        rows(accepted)
      ) : (
        <p className="text-xs text-muted-foreground">
          Personne pour l’instant. Un lien partagé sans accord rapporte le taux de chaque article.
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
