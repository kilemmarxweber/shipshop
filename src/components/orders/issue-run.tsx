"use client";

/**
 * Article livré qui pose problème : la course payée par le client pour le
 * rapporter à la boutique, ou pour le recevoir à nouveau. Même carte pour le
 * client (prix, paiement, code) et pour la boutique (proposition, code).
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Phone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import type { IssueReturn } from "@/lib/issue-return";
import { formatMoney } from "@/lib/utils";

type Kind = "ISSUE_BACK" | "ISSUE_AGAIN";

type RunState = {
  returnState: IssueReturn;
  redeliver: boolean;
  run: {
    id: string;
    kind: Kind;
    status: string;
    statusLabel: string;
    courier: { name: string; phone: string | null } | null;
    code: string | null;
    feeCents?: number;
    currency?: string;
    canCancel?: boolean;
  } | null;
  offer: {
    kind: Kind;
    cents: number;
    currency: string;
    courier: string;
    sameCourier: boolean;
    addressId: string;
    addresses: { id: string; text: string }[];
  } | null;
  unavailable: string | null;
  canOffer: boolean;
};

/** Course en cours, pour que les boutons autour de la carte suivent : « MOVING » = le livreur a l'article. */
export type OpenRun = "BACK" | "BACK_MOVING" | "AGAIN" | "AGAIN_MOVING" | null;

const REFRESH_MS = 8000;

function Code({ value, hint }: { value: string; hint: string }) {
  return (
    <div className="rounded-xl bg-card p-3 text-center">
      <p className="text-xs text-muted-foreground">{hint}</p>
      <p className="mt-1 font-mono text-2xl font-bold tracking-[0.25em]">
        {value.slice(0, 3)} {value.slice(3)}
      </p>
    </div>
  );
}

export function IssueRun({
  orderId,
  issueId,
  viewer,
  returnState,
  onReturnState,
  onRun,
}: {
  orderId: string;
  issueId: string;
  viewer: "BUYER" | "SHOP";
  /** État affiché autour de la carte : elle se relit quand il change. */
  returnState?: IssueReturn;
  /** Le livreur ou l'autre partie a fait avancer le dossier. */
  onReturnState?: () => void;
  onRun?: (run: OpenRun) => void;
}) {
  const [state, setState] = useState<RunState | null>(null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [poor, setPoor] = useState(false);
  const url = `/api/orders/${orderId}/issues/${issueId}/run`;
  const changed = useRef(onReturnState);
  const told = useRef(onRun);
  useEffect(() => {
    changed.current = onReturnState;
    told.current = onRun;
  });

  const load = useCallback(async () => {
    const query = addressId ? `?addressId=${encodeURIComponent(addressId)}` : "";
    const { res, data } = await fetchJson<RunState>(`${url}${query}`, { cache: "no-store" });
    if (!res.ok || !data) return;
    setState(data);
    if (returnState && data.returnState !== returnState) changed.current?.();
  }, [url, addressId, returnState]);

  const run = state?.run ?? null;
  const openRun: OpenRun =
    run && run.status !== "COMPLETED"
      ? `${run.kind === "ISSUE_BACK" ? "BACK" : "AGAIN"}${run.status === "IN_TRANSIT" ? "_MOVING" : ""}`
      : null;
  useEffect(() => told.current?.(openRun), [openRun]);
  const live = Boolean(openRun) || Boolean(state?.redeliver);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    if (!live) return () => clearTimeout(first);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, live]);

  async function send(body: object, done: string) {
    setBusy(true);
    setPoor(false);
    const { res, data } = await fetchJson<RunState & { error?: string; code?: string }>(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok || !data) {
      toast.error(data?.error ?? "Action impossible");
      setPoor(data?.code === "INSUFFICIENT_FUNDS");
      if (data?.code === "PRICE_CHANGED") void load();
      return;
    }
    toast.success(done);
    setState(data);
  }

  if (!state) return null;
  const { offer } = state;
  const buyer = viewer === "BUYER";

  if (run && run.status !== "COMPLETED") {
    const back = run.kind === "ISSUE_BACK";
    const name = run.courier?.name ?? null;
    const moving = run.status === "IN_TRANSIT";
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-border bg-surface p-3 text-xs">
        <p className="text-sm font-bold">
          {back
            ? buyer
              ? "Un livreur rapporte votre article"
              : "Un livreur vous rapporte l’article"
            : buyer
              ? "Un livreur vous apporte l’article"
              : "Un livreur porte l’article au client"}
        </p>
        <p className="text-muted-foreground">
          {name
            ? moving
              ? `${name} a l’article, en route vers ${back ? (buyer ? "la boutique" : "votre boutique") : buyer ? "vous" : "le client"}.`
              : `${name} : ${run.statusLabel.toLowerCase()}. ${back ? (buyer ? "Départ : chez vous." : "Départ : chez le client.") : "Départ : à la boutique."}`
            : "Recherche d’un livreur en cours."}
          {run.feeCents != null && run.currency ? ` Course payée : ${formatMoney(run.feeCents, run.currency)}.` : ""}
        </p>
        {run.code ? (
          <Code
            value={run.code}
            hint={
              buyer && !back
                ? "Regardez l’article, puis donnez ce code au livreur"
                : "Donnez ce code au livreur quand il prend l’article"
            }
          />
        ) : null}
        {!buyer && back ? (
          <p className="font-semibold">
            {moving
              ? "Quand vous avez l’article en main, appuyez sur « J’ai reçu l’article » devant le livreur."
              : "Vous pourrez confirmer la réception quand le livreur aura pris l’article."}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {run.courier?.phone ? (
            <a
              href={`tel:${run.courier.phone}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 font-semibold"
            >
              <Phone aria-hidden className="size-3.5" /> Appeler {name}
            </a>
          ) : null}
          {run.canCancel ? (
            <Button
              variant="outline"
              className="min-h-10"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Annuler la course ? Son prix revient en entier sur votre portefeuille.")) {
                  void send({ action: "cancel" }, "Course annulée et remboursée");
                }
              }}
            >
              Annuler la course
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  if (buyer && (offer || state.unavailable)) {
    const back = state.returnState === "AUTHORIZED";
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-border bg-surface p-3 text-xs">
        <p className="text-sm font-bold">{back ? "Vous ne voulez pas vous déplacer ?" : "Recevoir l’article à nouveau"}</p>
        {offer ? (
          <>
            <p className="text-muted-foreground">
              {offer.courier}
              {offer.sameCourier ? ", le livreur de cette commande," : ""}{" "}
              {back
                ? "peut venir prendre l’article et le rapporter à la boutique."
                : "peut aller chercher l’article à la boutique et vous l’apporter. Vous pouvez aussi passer le prendre."}{" "}
              La course est à vos frais.
            </p>
            {offer.addresses.length > 1 ? (
              <label className="block font-semibold">
                Votre adresse
                <select
                  className="mt-1 h-10 w-full rounded-lg border border-border bg-card px-2 text-sm font-normal"
                  value={offer.addressId}
                  onChange={(event) => setAddressId(event.target.value)}
                >
                  {offer.addresses.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.text}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="text-muted-foreground">Adresse : {offer.addresses[0]?.text}</p>
            )}
            <Button
              className="min-h-11 w-full"
              disabled={busy}
              onClick={() =>
                void send(
                  { action: "pay", addressId: offer.addressId, cents: offer.cents, currency: offer.currency },
                  "Course payée : le livreur est prévenu",
                )
              }
            >
              {busy ? "Paiement…" : `Payer ${formatMoney(offer.cents, offer.currency)} et faire venir ${offer.courier}`}
            </Button>
            <p className="text-muted-foreground">Remboursée en entier si vous l’annulez avant que le livreur ait l’article.</p>
            {poor ? (
              <Link href="/wallet" className="inline-flex min-h-10 items-center font-bold text-primary">
                Recharger mon portefeuille →
              </Link>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">{state.unavailable}</p>
        )}
      </div>
    );
  }

  if (!buyer && state.canOffer) {
    return (
      <Button
        size="sm"
        disabled={busy}
        className="mt-2 min-h-10 w-full"
        onClick={() => void send({ action: "offer" }, "Proposé : le client voit le prix et paie la course")}
      >
        Faire livrer au client, à ses frais
      </Button>
    );
  }
  if (!buyer && state.redeliver) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        Livraison proposée : le client doit payer la course, ou passer prendre l’article.
      </p>
    );
  }
  if (run?.kind === "ISSUE_AGAIN" && state.returnState === "NONE") {
    return (
      <p className="mt-2 text-xs font-semibold">
        {buyer ? "L’article vous a été livré à nouveau." : "L’article a été remis au client. Vous pouvez clore le signalement."}
      </p>
    );
  }
  return null;
}
