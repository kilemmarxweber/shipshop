"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PackageX, Truck } from "lucide-react";
import { toast } from "sonner";
import { PhotoRow } from "@/components/photo-input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { fetchJson } from "@/lib/fetch-json";
import type { IssueReturn } from "@/lib/issue-return";
import { cn, formatMoney } from "@/lib/utils";

type Tab = "open" | "refunds" | "closed";

type Issue = {
  id: string;
  status: string;
  typeLabel: string;
  description: string;
  createdAt: string;
  photos: string[];
  returnState: IssueReturn;
  refundable: boolean;
  refund: {
    status: string;
    refundCents: number;
    shippingRefundCents: number;
    currency: string;
    dueDeadline: string | null;
    suspendedAt: string | null;
    refundedAt: string | null;
    note: string | null;
  } | null;
  order: {
    id: string;
    status: string;
    delivery: boolean;
    productCents: number;
    shippingCents: number;
    currency: string;
    title: string;
    buyer: string | null;
    shop: string;
    shopSlug: string | null;
  };
};

type Preview = {
  currency: string;
  delivery: boolean;
  pickupProof: "PARCEL_SCAN" | "COURIER_PICKUP" | "COURIER_DELIVERY" | null;
  productRefundCents: number;
  shippingPaidCents: number;
  shippingRefundCents: number;
  refundCents: number;
  sellerDueCents: number;
  shipCashCents: number;
  covered: boolean;
  missingCents: number;
  dueDays: number;
};

const TABS: [Tab, string][] = [
  ["open", "À trancher"],
  ["refunds", "Remboursements en attente"],
  ["closed", "Historique"],
];

const EMPTY: Record<Tab, string> = {
  open: "Aucun signalement à trancher.",
  refunds: "Aucun remboursement en attente.",
  closed: "Aucun signalement clos.",
};

const STATUS_LABEL: Record<string, string> = {
  OPEN: "Sans réponse",
  SELLER_REPLIED: "Boutique a répondu",
  CHANGE_CONFIRMED: "Changement confirmé",
  RESOLVED: "Clos",
  REJECTED: "Refusé",
};

const PROOF_LABEL: Record<NonNullable<Preview["pickupProof"]>, string> = {
  PARCEL_SCAN: "le livreur a scanné le colis au retrait",
  COURIER_PICKUP: "le livreur a confirmé avoir récupéré le colis",
  COURIER_DELIVERY: "le livreur a validé la livraison",
};

const NOTE_MIN = 5;

function when(iso: string) {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function day(iso: string) {
  return new Date(iso).toLocaleDateString("fr-FR");
}

/** File « Soucis après remise » (owner / admin plateforme). */
export function OrderIssuesAdmin() {
  const [tab, setTab] = useState<Tab>("open");
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [version, setVersion] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchJson<{ issues?: Issue[]; error?: string }>(
      `/api/admin/order-issues?status=${tab}`,
    ).then(({ res, data }) => {
      if (!alive) return;
      if (!res.ok) toast.error(data?.error ?? "Signalements indisponibles");
      setIssues(res.ok ? (data?.issues ?? []) : []);
    });
    return () => {
      alive = false;
    };
  }, [tab, version]);

  function switchTab(next: Tab) {
    if (next === tab) return;
    setIssues(null);
    setOpenId(null);
    setTab(next);
  }

  function done() {
    setOpenId(null);
    setVersion((v) => v + 1);
  }

  return (
    <section className="mt-4">
      <div className="flex flex-wrap gap-1.5">
        {TABS.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={tab === key ? "default" : "outline"}
            aria-pressed={tab === key}
            onClick={() => switchTab(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      {issues === null ? (
        <p className="mt-4 text-xs text-muted-foreground">Chargement…</p>
      ) : issues.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">{EMPTY[tab]}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {issues.map((issue) => (
            <li
              key={issue.id}
              className="rounded-2xl border border-border bg-surface p-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-muted-foreground">
                    {issue.typeLabel} · {when(issue.createdAt)}
                  </p>
                  <Link
                    href={`/orders/${issue.order.id}`}
                    className="mt-0.5 block text-sm font-semibold hover:underline"
                  >
                    {issue.order.title}
                  </Link>
                  <p className="text-[11px] text-muted-foreground">
                    {issue.order.buyer ?? "Client"} · {issue.order.shop} ·{" "}
                    {formatMoney(issue.order.productCents, issue.order.currency)}
                    {issue.order.shippingCents > 0
                      ? ` + ${formatMoney(issue.order.shippingCents, issue.order.currency)} de livraison`
                      : ""}
                  </p>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    issue.status === "OPEN" || issue.status === "SELLER_REPLIED"
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {STATUS_LABEL[issue.status] ?? issue.status}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-2 px-2 py-1.5 text-xs">
                {issue.description}
              </p>
              <PhotoRow photos={issue.photos} />
              <ReturnStep issue={issue} onDone={done} />
              {issue.refund ? <RefundState refund={issue.refund} /> : null}
              {issue.refundable ? (
                openId === issue.id ? (
                  <DecisionForm
                    issue={issue}
                    onDone={done}
                    onClose={() => setOpenId(null)}
                  />
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => setOpenId(issue.id)}
                  >
                    Décider
                  </Button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const RETURN_LABEL: Record<Exclude<IssueReturn, "NONE">, string> = {
  AUTHORIZED: "Retour autorisé : l’article n’est pas encore revenu à la boutique",
  RECEIVED: "Article rendu, reçu par la boutique",
};

/** Retour de l'article : autorisé par la boutique ou l'équipe, puis reçu. */
function ReturnStep({ issue, onDone }: { issue: Issue; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const open = issue.status === "OPEN" || issue.status === "SELLER_REPLIED";
  const label = issue.returnState === "NONE" ? null : RETURN_LABEL[issue.returnState];
  if (!open) return label ? <p className="mt-2 text-xs font-semibold">{label}</p> : null;

  async function send(action: "authorize_return" | "confirm_return") {
    const receiving = action === "confirm_return";
    const ok = await confirm({
      title: receiving ? "Article revenu à la boutique ?" : "Autoriser le retour ?",
      description: receiving
        ? "Confirmez seulement si la boutique a l’article en main."
        : "Le client est invité à rapporter l’article. Aucun remboursement tant que la boutique ne l’a pas reçu.",
      confirmLabel: receiving ? "Article reçu" : "Autoriser",
    });
    if (!ok) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/orders/${issue.order.id}/issues/${issue.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(false);
    if (!res.ok) toast.error(data?.error ?? "Action impossible");
    onDone();
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {label ? <p className="text-xs font-semibold">{label}</p> : null}
      {issue.returnState === "RECEIVED" ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void send(issue.returnState === "NONE" ? "authorize_return" : "confirm_return")}
        >
          {issue.returnState === "NONE" ? "Autoriser le retour" : "Article reçu par la boutique"}
        </Button>
      )}
      <ConfirmDialog />
    </div>
  );
}

function RefundState({ refund }: { refund: NonNullable<Issue["refund"]> }) {
  const amount = formatMoney(refund.refundCents, refund.currency);
  const pending = refund.status === "PENDING_FUNDS";
  return (
    <div
      className={cn(
        "mt-2 rounded-lg px-2 py-1.5 text-xs",
        pending
          ? "bg-amber-500/10 text-amber-800 dark:text-amber-200"
          : "bg-trust/10 text-trust",
      )}
    >
      <p className="font-semibold">
        {pending
          ? `${amount} en attente de l'argent de la boutique`
          : `${amount} remboursés${refund.refundedAt ? ` le ${day(refund.refundedAt)}` : ""}`}
      </p>
      {pending && refund.dueDeadline ? (
        <p>
          {refund.suspendedAt
            ? `Délai dépassé le ${day(refund.dueDeadline)} : boutiques suspendues.`
            : `La boutique a jusqu'au ${day(refund.dueDeadline)}.`}
        </p>
      ) : null}
      {refund.note ? <p>Motif : {refund.note}</p> : null}
    </div>
  );
}

function DecisionForm({
  issue,
  onDone,
  onClose,
}: {
  issue: Issue;
  onDone: () => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm, ConfirmDialog } = useConfirmDialog();
  const noteOk = note.trim().length >= NOTE_MIN;
  const open = issue.status === "OPEN" || issue.status === "SELLER_REPLIED";

  useEffect(() => {
    let alive = true;
    void fetchJson<{ preview?: Preview; error?: string }>(
      `/api/admin/order-issues/${issue.id}/refund`,
    ).then(({ res, data }) => {
      if (!alive) return;
      setPreview(res.ok ? (data?.preview ?? null) : null);
      setError(res.ok ? null : (data?.error ?? "Calcul impossible"));
    });
    return () => {
      alive = false;
    };
  }, [issue.id, version]);

  async function refund() {
    if (!preview) return;
    const amount = formatMoney(preview.refundCents, preview.currency);
    const ok = await confirm({
      title: `Rembourser ${amount} au client ?`,
      description: preview.covered
        ? `${formatMoney(preview.sellerDueCents, preview.currency)} sont repris à la boutique et le client est remboursé tout de suite. Cette décision est définitive.`
        : `La boutique n'a pas encore l'argent : elle a ${preview.dueDays} jours pour le rendre, puis ses boutiques sont suspendues. Le client est remboursé dès que l'argent est là. Cette décision est définitive.`,
      confirmLabel: `Rembourser ${amount}`,
    });
    if (!ok) return;
    setBusy(true);
    const { res, data } = await fetchJson<{
      status?: string;
      error?: string;
      code?: string;
    }>(`/api/admin/order-issues/${issue.id}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        note: note.trim(),
        expectedRefundCents: preview.refundCents,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Remboursement impossible");
      if (data?.code === "ALREADY_DECIDED") onDone();
      else setVersion((v) => v + 1);
      return;
    }
    toast.success(
      data?.status === "REFUNDED"
        ? `Client remboursé de ${amount}`
        : "Remboursement accordé, en attente de l'argent de la boutique",
    );
    onDone();
  }

  async function refuse() {
    const ok = await confirm({
      title: "Refuser le remboursement ?",
      description:
        "Le signalement est clos et le motif est envoyé au client dans la conversation.",
      confirmLabel: "Refuser",
    });
    if (!ok) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/orders/${issue.order.id}/issues/${issue.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", note: note.trim() }),
      },
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return;
    }
    toast.success("Signalement refusé");
    onDone();
  }

  return (
    <div className="mt-3 space-y-3 border-t border-border pt-3">
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : !preview ? (
        <p className="text-xs text-muted-foreground">Calcul du montant…</p>
      ) : (
        <dl className="space-y-1 text-xs">
          <Row
            label="Article"
            value={formatMoney(preview.productRefundCents, preview.currency)}
          />
          {preview.shippingPaidCents > 0 ? (
            <Row
              label="Livraison"
              value={formatMoney(preview.shippingRefundCents, preview.currency)}
            />
          ) : null}
          <Row
            strong
            label="Le client reçoit"
            value={formatMoney(preview.refundCents, preview.currency)}
          />
          <Row
            label={
              preview.shipCashCents > 0
                ? "Repris à la boutique (dont ShopCash)"
                : "Repris à la boutique"
            }
            value={formatMoney(preview.sellerDueCents, preview.currency)}
          />
          {preview.shippingPaidCents > 0 ? (
            <p className="flex gap-1.5 pt-1 text-muted-foreground">
              {preview.pickupProof ? (
                <Truck className="size-3.5 shrink-0" aria-hidden />
              ) : (
                <PackageX className="size-3.5 shrink-0" aria-hidden />
              )}
              {preview.pickupProof
                ? `Livraison non remboursée : ${PROOF_LABEL[preview.pickupProof]}.`
                : "Livraison remboursée : le livreur n'a jamais récupéré l'article."}
            </p>
          ) : null}
          {!preview.covered ? (
            <p className="pt-1 text-amber-700 dark:text-amber-300">
              Il manque {formatMoney(preview.missingCents, preview.currency)} à
              la boutique : le client attendra, {preview.dueDays} jours au plus
              avant la suspension des boutiques.
            </p>
          ) : null}
        </dl>
      )}
      <div>
        <label
          htmlFor={`note-${issue.id}`}
          className="text-xs font-semibold"
        >
          Motif, envoyé au client et à la boutique
        </label>
        <Textarea
          id={`note-${issue.id}`}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ex. article cassé, photo reçue"
          className="mt-1 min-h-16 bg-surface-2"
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          disabled={busy || !preview || !noteOk}
          onClick={() => void refund()}
        >
          {preview
            ? `Rembourser ${formatMoney(preview.refundCents, preview.currency)}`
            : "Rembourser"}
        </Button>
        {open ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !noteOk}
            onClick={() => void refuse()}
          >
            Refuser
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          Fermer
        </Button>
      </div>
      <ConfirmDialog />
    </div>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "font-bold")}>
      <dt className={cn(!strong && "text-muted-foreground")}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
