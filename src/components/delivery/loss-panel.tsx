"use client";

/** Colis perdus ou abîmés : déclaration et suivi (société), contrôle (Kwetu Shop). */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";

type Claim = {
  id: string;
  orderId: string;
  type: "LOST" | "DAMAGED";
  note: string;
  status: "NOTIFIED" | "INVOICED" | "REPLACED" | "REFUNDED";
  dueAt: string;
  currency: string;
  amountCents: number;
  invoiceNumber: string | null;
  paidBy: "WALLET" | "INVOICE" | "PLATFORM" | null;
  overdue: boolean;
  repaidAt: string | null;
  paymentReference: string | null;
  buyerRefundedAt: string | null;
  cededToCompanyId: string | null;
  createdAt: string;
  company: { legalName: string };
  order: { quantity: number; product: { title: string }; shop: { name: string } };
  replacementOrder: {
    status: string;
    courierPickedUpAt: string | null;
    deliveryCompanyId: string | null;
    shop: { name: string };
  } | null;
};

type Listing = {
  claims: Claim[];
  debts: { companyId: string; company: string; currency: string; principalCents: number; penaltyCents: number; totalCents: number }[];
  orders?: { id: string; title: string; courier: string | null; commune: string | null }[];
  canDeclare?: boolean;
  companies?: { id: string; legalName: string }[];
};

const FIELD = "h-10 w-full min-w-0 rounded-lg border border-border bg-card px-2 text-sm";
const date = (value: string) =>
  new Date(value).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function statusText(claim: Claim) {
  switch (claim.status) {
    case "NOTIFIED":
      return `Débit prévu le ${date(claim.dueAt)}`;
    case "INVOICED":
      return `Facture ${claim.invoiceNumber} à payer`;
    case "REPLACED":
      return `Racheté chez ${claim.replacementOrder?.shop.name ?? "le Business"}`;
    case "REFUNDED":
      return "Acheteur remboursé en entier";
  }
}

/** `companyId` : espace de la société. Sans lui : tous les dossiers (Kwetu Shop). */
export function LossPanel({ companyId }: { companyId?: string }) {
  const url = companyId ? `/api/partners/${companyId}/losses` : "/api/admin/losses";
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { res, data: body } = await fetchJson<Listing & { error?: string }>(url, { cache: "no-store" });
    if (!res.ok || !body?.claims) return setError(body?.error ?? "Dossiers indisponibles");
    setError(null);
    setData(body);
  }, [url]);

  useEffect(() => {
    const start = () => void load();
    start();
  }, [load]);

  async function send(path: string, body: object, done: string) {
    setBusy(true);
    const { res, data: answer } = await fetchJson<{ error?: string }>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) toast.error(answer?.error ?? "Action impossible");
    else toast.success(done);
    await load();
    setBusy(false);
    return res.ok;
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (!data) return <PageLoader />;
  return (
    <div className="space-y-3">
      {companyId && data.canDeclare ? (
        <DeclareForm orders={data.orders ?? []} busy={busy} onSend={(body) => send(url, body, "Perte déclarée")} />
      ) : null}
      {data.debts.map((debt) => (
        <div key={`${debt.companyId}:${debt.currency}`} className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <p className="font-semibold">
            {companyId ? "Société suspendue : " : `${debt.company} doit `}
            {formatMoney(debt.totalCents, debt.currency)}
            {companyId ? " à payer à Kwetu Shop pour reprendre" : ""}
          </p>
          <p className="text-xs">
            {formatMoney(debt.principalCents, debt.currency)} avancés par Kwetu Shop + amende de{" "}
            {formatMoney(debt.penaltyCents, debt.currency)} (50 %).
          </p>
          {companyId ? null : (
            <ReinstateForm
              busy={busy}
              onSend={(body) => send(`/api/admin/losses/companies/${debt.companyId}`, body, "Société réactivée")}
            />
          )}
        </div>
      ))}
      {data.claims.length === 0 ? <p className="text-sm text-muted-foreground">Aucun colis perdu ou abîmé.</p> : null}
      <ul className="space-y-3">
        {data.claims.map((claim) => (
          <li key={claim.id} className="space-y-1 rounded-xl border border-border bg-card p-3 text-sm">
            <div className="flex justify-between gap-3">
              <p className="font-semibold">
                {claim.order.product.title}
                {claim.order.quantity > 1 ? ` × ${claim.order.quantity}` : ""}
              </p>
              <p className="shrink-0 font-semibold">{formatMoney(claim.amountCents, claim.currency)}</p>
            </div>
            <p className="text-xs text-muted-foreground">
              {claim.type === "LOST" ? "Perdu" : "Abîmé"} · {claim.order.shop.name}
              {companyId ? "" : ` · ${claim.company.legalName}`} · {date(claim.createdAt)}
            </p>
            <p className="text-xs">{claim.note}</p>
            <p className="text-xs font-medium">{statusText(claim)}</p>
            {claim.paidBy ? (
              <p className="text-xs text-muted-foreground">
                {claim.paidBy === "WALLET"
                  ? "Payé par le portefeuille"
                  : claim.paidBy === "PLATFORM"
                    ? `Avancé par Kwetu Shop${claim.repaidAt ? ", remboursé avec l'amende" : ""}`
                    : `Payé par facture (${claim.paymentReference})`}
              </p>
            ) : null}
            {claim.status === "INVOICED" && claim.buyerRefundedAt ? (
              <p className="text-xs text-muted-foreground">L&apos;acheteur est déjà remboursé.</p>
            ) : null}
            {companyId ? (
              <CedeForm
                claim={claim}
                companyId={companyId}
                companies={data.companies ?? []}
                busy={busy}
                onSend={async (target) => {
                  if (!(await askConfirm({ title: "Céder la livraison ?", confirmLabel: "Céder" }))) return;
                  void send(`${url}/${claim.id}`, { action: "cede", companyId: target }, "Course cédée");
                }}
              />
            ) : claim.status === "INVOICED" ? (
              <>
                <PaidForm
                  busy={busy}
                  onSend={(reference) => send(`${url}/${claim.id}`, { reference }, "Facture réglée")}
                />
                {claim.overdue ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Kwetu Shop paie cette facture et suspend ${claim.company.legalName} ?`)) {
                        void send(`${url}/${claim.id}`, { action: "advance" }, "Facture payée, société suspendue");
                      }
                    }}
                  >
                    Payer à sa place et suspendre
                  </Button>
                ) : null}
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DeclareForm({
  orders,
  busy,
  onSend,
}: {
  orders: NonNullable<Listing["orders"]>;
  busy: boolean;
  onSend: (body: object) => Promise<boolean>;
}) {
  const [orderId, setOrderId] = useState("");
  const [type, setType] = useState("LOST");
  const [note, setNote] = useState("");
  if (orders.length === 0) return null;
  return (
    <form
      className="space-y-2 rounded-xl border border-border bg-card p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const sure = window.confirm(
          "Déclarer ce colis ? Le remplacement ou le remboursement sera à la charge de la société dans 24 h. Cette déclaration ne peut pas être annulée.",
        );
        if (sure && (await onSend({ orderId, type, note }))) {
          setOrderId("");
          setNote("");
        }
      }}
    >
      <p className="text-sm font-semibold">Déclarer un colis perdu ou abîmé</p>
      <select className={FIELD} value={orderId} onChange={(e) => setOrderId(e.target.value)} aria-label="Colis">
        <option value="">Choisir le colis</option>
        {orders.map((order) => (
          <option key={order.id} value={order.id}>
            {[order.title, order.courier, order.commune].filter(Boolean).join(" · ")}
          </option>
        ))}
      </select>
      <select className={FIELD} value={type} onChange={(e) => setType(e.target.value)} aria-label="Problème">
        <option value="LOST">Perdu</option>
        <option value="DAMAGED">Abîmé</option>
      </select>
      <input
        className={FIELD}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Ce qui s'est passé"
        maxLength={500}
        aria-label="Ce qui s'est passé"
      />
      <Button type="submit" size="sm" disabled={busy || !orderId || note.trim().length < 3}>
        Déclarer
      </Button>
    </form>
  );
}

function CedeForm({
  claim,
  companyId,
  companies,
  busy,
  onSend,
}: {
  claim: Claim;
  companyId: string;
  companies: { id: string; legalName: string }[];
  busy: boolean;
  onSend: (companyId: string) => void;
}) {
  const [target, setTarget] = useState("");
  const next = claim.replacementOrder;
  const movable =
    next &&
    !next.courierPickedUpAt &&
    next.deliveryCompanyId === companyId &&
    ["PAID", "ASSIGNED", "FULFILLING"].includes(next.status);
  if (!movable || companies.length === 0) return null;
  return (
    <div className="space-y-1 pt-1">
      <div className="flex gap-2">
        <select className={FIELD} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Société">
          <option value="">Céder la livraison à…</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.legalName}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" disabled={busy || !target} onClick={() => onSend(target)}>
          Céder
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Les frais de livraison iront à la société choisie.</p>
    </div>
  );
}

function PaidForm({ busy, onSend }: { busy: boolean; onSend: (reference: string) => void }) {
  const [reference, setReference] = useState("");
  return (
    <div className="flex gap-2 pt-1">
      <input
        className={FIELD}
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        placeholder="Référence du paiement reçu"
        aria-label="Référence du paiement reçu"
      />
      <Button type="button" size="sm" disabled={busy || reference.trim().length < 3} onClick={() => onSend(reference)}>
        Facture payée
      </Button>
    </div>
  );
}

function ReinstateForm({ busy, onSend }: { busy: boolean; onSend: (body: { reference?: string }) => void }) {
  const [reference, setReference] = useState("");
  return (
    <div className="flex flex-wrap gap-2">
      <input
        className={`${FIELD} flex-1`}
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        placeholder="Référence du paiement reçu"
        aria-label="Référence du paiement reçu"
      />
      <Button type="button" size="sm" disabled={busy || reference.trim().length < 3} onClick={() => onSend({ reference })}>
        Paiement reçu
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onSend({})}>
        Prélever sur son portefeuille
      </Button>
    </div>
  );
}
