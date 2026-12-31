"use client";

/** Code PIN du portefeuille : état, gel et appareils. */
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { Pager } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PinFlow, pinRequest, type PinFlowKind, type PinStatus } from "@/components/wallet/pin-flow";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { AlertCircle, ChevronRight, HelpCircle, KeyRound, ShieldCheck, Snowflake, Sun } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Device = {
  id: string;
  label: string | null;
  current: boolean;
  lastSeenAt: string;
  revokedAt: string | null;
  lastAction: string | null;
  lastActionAt: string | null;
};

const pinDate = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export default function WalletPinPage() {
  usePageBack({ fallbackHref: "/wallet" });
  const [status, setStatus] = useState<PinStatus | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [failure, setFailure] = useState<{ status: number; message: string } | null>(null);
  const [flow, setFlow] = useState<PinFlowKind | null>(null);
  const [freezing, setFreezing] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [state, list] = await Promise.all([
      fetchJson<PinStatus & { error?: string }>("/api/wallet/pin", { cache: "no-store" }),
      fetchJson<{ devices?: Device[]; page?: number; pages?: number }>(`/api/wallet/devices?page=${page}`, {
        cache: "no-store",
      }),
    ]);
    if (!state.res.ok || !state.data) {
      setFailure({ status: state.res.status, message: state.data?.error ?? "Impossible de charger pour le moment" });
      return;
    }
    setFailure(null);
    setStatus(state.data);
    setDevices(list.data?.devices ?? []);
    setPages(list.data?.pages ?? 1);
    // La liste a pu raccourcir : le serveur renvoie alors la dernière page.
    if (list.data?.page && list.data.page !== page) setPage(list.data.page);
  }, [page]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  function done() {
    setFlow(null);
    void load();
  }

  async function act(path: string, method: string, message: string) {
    setBusy(true);
    const { res, data } = await pinRequest(path, method);
    if (res.ok) toast.success(message);
    else toast.error(data?.error ?? "Opération impossible pour le moment");
    await load();
    setBusy(false);
    setFreezing(false);
  }

  if (failure) {
    return (
      <div className="mx-auto grid max-w-lg gap-3 px-4 py-6 text-center">
        <p className="text-sm text-muted-foreground">{failure.message}</p>
        {failure.status === 401 ? (
          <Link href="/auth/login" className="font-bold text-primary">
            Se connecter
          </Link>
        ) : (
          <Button onClick={() => void load()}>Réessayer</Button>
        )}
      </div>
    );
  }
  if (!status) return <PageLoader />;

  return (
    <div className="mx-auto grid max-w-lg gap-3 px-4 pb-6">
      <h1 className="text-xl font-extrabold">Code PIN du portefeuille</h1>
      {flow ? (
        <PinFlow
          key={flow.type}
          flow={flow}
          status={status}
          onDone={done}
          onForgot={() => setFlow({ type: "reset" })}
          onClose={() => setFlow(null)}
        />
      ) : !status.hasPin ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl border border-border bg-card p-6 text-center">
          <KeyRound className="size-9" aria-hidden />
          <h2 className="text-lg font-extrabold">Protège ton portefeuille</h2>
          <p className="text-sm text-muted-foreground">
            Un code à 4 chiffres, différent de ton mot de passe, demandé avant chaque paiement, retrait ou transfert.
          </p>
          <Button className="w-full" onClick={() => setFlow({ type: "create" })}>Créer mon code PIN</Button>
        </div>
      ) : (
        <>
          <Overview
            data={status}
            busy={busy}
            onCancelReset={() =>
              void askConfirm({
                title: "Annuler la demande ?",
                description: "Le nouveau code ne sera pas activé : ton code actuel reste valable.",
                confirmLabel: "Annuler la demande",
              }).then((sure) => {
                if (sure) void act("/api/wallet/pin/reset", "DELETE", "Demande annulée : ton code actuel reste valable");
              })
            }
          />
          <div className="rounded-3xl border border-border bg-card px-4 py-1">
            {status.disabled ? null : (
              <Action icon={KeyRound} label="Changer mon code" onClick={() => setFlow({ type: "change" })} />
            )}
            <Action icon={HelpCircle} label="Code oublié" onClick={() => setFlow({ type: "reset" })} />
            {status.frozen ? (
              <Action icon={Sun} label="Dégeler le portefeuille" onClick={() => setFlow({ type: "unfreeze" })} />
            ) : (
              <Action icon={Snowflake} label="Geler le portefeuille" danger onClick={() => setFreezing(true)} />
            )}
          </div>

          {devices.length ? (
            <div className="rounded-3xl border border-border bg-card px-4 py-3">
              <p className="pb-1 text-xs font-bold text-muted-foreground">Appareils qui ont payé avec ton code</p>
              {devices.map((device) => (
                <div key={device.id} className="flex min-h-14 items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold">
                      {device.label ?? "Appareil"}
                      {device.current ? " · cet appareil" : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {device.revokedAt
                        ? "Retiré"
                        : device.lastAction && device.lastActionAt
                          ? `${device.lastAction} · ${pinDate(device.lastActionAt)}`
                          : `Vu le ${pinDate(device.lastSeenAt)}`}
                    </p>
                  </div>
                  {device.current ? null : (
                    <Button
                      variant={device.revokedAt ? "ghost" : "destructive"}
                      onClick={() =>
                        setFlow({ type: "device", id: device.id, action: device.revokedAt ? "restore" : "revoke" })
                      }
                    >
                      {device.revokedAt ? "Remettre" : "Retirer"}
                    </Button>
                  )}
                </div>
              ))}
              <div className="py-2">
                <Pager page={page} pages={pages} onPage={setPage} />
              </div>
            </div>
          ) : null}
        </>
      )}

      <Dialog open={freezing} onOpenChange={(open) => !open && !busy && setFreezing(false)}>
        <DialogContent showCloseButton={false}>
          <DialogTitle className="font-extrabold">Geler le portefeuille ?</DialogTitle>
          <p className="text-muted-foreground">
            Plus aucun paiement, retrait ni transfert tant que tu ne le dégèles pas avec ton code PIN. Utile si tu as
            perdu ton téléphone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setFreezing(false)}>Retour</Button>
            <Button disabled={busy} onClick={() => void act("/api/wallet/freeze", "POST", "Portefeuille gelé")}>
              Geler
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Overview({ data, busy, onCancelReset }: { data: PinStatus; busy: boolean; onCancelReset: () => void }) {
  const title = data.frozen
    ? "Portefeuille gelé"
    : data.disabled
      ? "Code désactivé après trop d'essais"
      : data.lockedUntil
        ? `Bloqué jusqu'au ${pinDate(data.lockedUntil)}`
        : null;
  const Icon = title ? AlertCircle : ShieldCheck;
  const tone = title ? "text-destructive" : "";
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-border bg-card p-6 text-center">
      <Icon className={`size-9 ${tone}`} aria-hidden />
      <h2 className={`text-lg font-extrabold ${tone}`}>{title ?? "Code PIN actif"}</h2>
      {data.disabled && !data.pendingResetAt && !data.reviewPending ? (
        <p className="text-sm text-muted-foreground">Choisis « Code oublié » pour en créer un nouveau.</p>
      ) : null}
      {data.pendingResetAt || data.reviewPending ? (
        <>
          <p className="text-sm text-muted-foreground">
            {data.reviewPending
              ? "Ton nouveau code attend la validation de l'équipe Kuetu Shop : tes coordonnées ont changé il y a moins de 48 heures."
              : `Un nouveau code sera actif le ${pinDate(data.pendingResetAt!)}.`}{" "}
            Si tu n&apos;as rien demandé, annule et change ton mot de passe.
          </p>
          <Button variant="outline" className="w-full" disabled={busy} onClick={onCancelReset}>
            Annuler la demande
          </Button>
        </>
      ) : null}
      {data.withdrawHoldUntil ? (
        <p className="text-sm text-muted-foreground">
          {data.withdrawBlocked
            ? "Retraits et transferts suspendus : le support vérifie le changement de ton numéro ou de ton e-mail."
            : `Retraits et transferts suspendus jusqu'au ${pinDate(data.withdrawHoldUntil)} : ton numéro ou ton e-mail a changé.`}
        </p>
      ) : null}
    </div>
  );
}

function Action({
  icon: Icon,
  label,
  danger,
  onClick,
}: {
  icon: typeof KeyRound;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-13 w-full items-center gap-3 text-left text-sm font-bold ${danger ? "text-destructive" : ""}`}
    >
      <Icon className="size-5" aria-hidden />
      <span className="flex-1">{label}</span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </button>
  );
}
