"use client";

/**
 * ShipDeal 2.0 — espace vendeur des précommandes : alertes, étapes,
 * besoins par produit, lots d'approvisionnement (réception, contrôle,
 * attribution), colis prêts, devis de livraison, annulations.
 */
import { FormDialog, nextFormKey, type FormSpec } from "@/components/shipdeal/form-dialog";
import {
  BEFORE_HANDOVER_STAGES,
  PREORDER_STAGE_LABEL,
  PreorderStageBadge,
  formatDay,
  fromDateInput,
  postPreorder,
  toDateInput,
  variantLabel,
} from "@/components/shipdeal/preorder-ui";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import { cn, formatMoney } from "@/lib/utils";
import { trustWords } from "@/lib/business/shop-words";
import { AlertTriangle, Loader2, Package, RefreshCw } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { mediaCoverUrl } from "@/lib/media";

type ShopAccess = {
  id: string;
  name: string;
  currency: string;
  shipDealPreorderEnabled: boolean;
  shipDealAutoReady: boolean;
  verified: boolean;
  businessType?: { id: string; label: string } | null;
  canPreorder: boolean;
  preorderBlock: "FEATURE_OFF" | "SHOP_NOT_VERIFIED" | "PILOT_OFF" | null;
  isActive?: boolean;
  /** PREORDER_REFUND_OVERDUE : suspendue, remboursement client non couvert à temps */
  suspendedReason?: string | null;
};

/** Avance versée au vendeur et pas encore reprise. */
function activeAdvance(deal: DealRow) {
  return deal.sellerAdvancedAt && !deal.sellerAdvanceReclaimedAt
    ? (deal.sellerAdvanceCents ?? 0)
    : 0;
}

function refundDescription(deal: DealRow, lead: string) {
  const advance = activeAdvance(deal);
  return advance > 0
    ? `${lead} Les ${formatMoney(advance, deal.currency)} déjà reçus sont repris sur votre portefeuille pour ce remboursement.`
    : lead;
}

type DealRow = {
  id: string;
  token: string;
  stage: string | null;
  shopId: string;
  productId: string;
  quantity: number;
  allocatedQty: number;
  missingQty: number;
  negotiatedCents: number;
  totalCents: number;
  currency: string;
  optionColor: string | null;
  optionSize: string | null;
  paidAt: string | null;
  estimatedReadyAt: string | null;
  late: boolean;
  delayedAt: string | null;
  delayReason: string | null;
  readyAt: string | null;
  cancelRequestedAt: string | null;
  cancelReason: string | null;
  supplyId: string | null;
  orderId: string | null;
  /** Prix net déjà versé au vendeur (null : versé à la remise) */
  sellerAdvanceCents: number | null;
  sellerAdvanceFeeCents: number | null;
  sellerAdvancedAt: string | null;
  sellerAdvanceReclaimedAt: string | null;
  /** Annulée, remboursement en attente : l'avance doit revenir avant la date limite */
  refundDueAt?: string | null;
  refundDueDeadline?: string | null;
  refundDueSuspendedAt?: string | null;
  product: { id: string; title: string; images: string[] };
  buyer: { id: string; name: string | null; image: string | null };
  fulfillment: {
    id: string;
    type: "PICKUP" | "DELIVERY";
    status: string;
    feeCents: number | null;
    deliveryAddress: string | null;
    contactPhone: string | null;
    orderId: string | null;
  } | null;
};

type Need = {
  shopId: string;
  productId: string;
  optionColor: string | null;
  optionSize: string | null;
  title: string;
  image: string | null;
  deals: number;
  neededQty: number;
  incomingQty: number;
  unallocatedQty: number;
  uncoveredQty: number;
  oldestPaidAt: string | null;
  late: number;
};

type Receipt = {
  id: string;
  receivedQty: number;
  acceptedQty: number;
  damagedQty: number;
  missingQty: number;
  status: "PENDING_CHECK" | "VERIFIED";
  note: string | null;
  receivedAt: string;
  verifiedAt: string | null;
};

type Supply = {
  id: string;
  shopId: string;
  productId: string;
  optionColor: string | null;
  optionSize: string | null;
  supplierName: string | null;
  supplierRef: string | null;
  note: string | null;
  expectedQty: number;
  receivedQty: number;
  acceptedQty: number;
  damagedQty: number;
  allocatedQty: number;
  releasedToStockQty: number;
  unallocatedQty: number;
  status: string;
  estimatedAt: string | null;
  createdAt: string;
  closedAt: string | null;
  product: { id: string; title: string; images: string[] };
  linkedDeals: number;
  receipts: Receipt[];
  allocations: { id: string; shipDealId: string; quantity: number; createdAt: string }[];
};

type Dashboard = {
  featureEnabled: boolean;
  shops: ShopAccess[];
  counts: Record<string, number>;
  deals: DealRow[];
  /** Annulées dont le remboursement attend l'avance du vendeur */
  refundsDue?: DealRow[];
  needs: Need[];
  supplies: Supply[];
  attention: {
    late: number;
    receiptsToCheck: number;
    readyToDeclare: number;
    deliveryToQuote: number;
    cancelRequests: number;
  };
};

const SUPPLY_STATUS_LABEL: Record<string, string> = {
  PLANNED: "Prévu",
  ORDERED: "Commandé",
  IN_TRANSIT: "En transit",
  PARTIALLY_RECEIVED: "Reçu en partie",
  RECEIVED: "Reçu",
  CANCELLED: "Annulé",
};

const OPEN_SUPPLY = ["PLANNED", "ORDERED", "IN_TRANSIT", "PARTIALLY_RECEIVED"];
/** Étapes où le vendeur peut encore déclarer le produit introuvable. */
const UNAVAILABLE_FROM = ["SUPPLY_PENDING", "SUPPLYING", "PARTIALLY_RECEIVED"];

const BLOCK_MESSAGE: Record<string, string> = {
  FEATURE_OFF:
    "La précommande n’est pas encore ouverte sur Kuetu Shop. Les précommandes déjà payées restent gérables ici.",
  SHOP_NOT_VERIFIED: "La précommande est réservée aux vendeurs dont l’identité a été contrôlée.",
  PILOT_OFF:
    "Précommande non activée pour ce Business (programme pilote). L’équipe Kuetu Shop l’active sur demande.",
};

type View = "deals" | "needs" | "supplies";

async function fetchDashboard(stage: string | null): Promise<Dashboard> {
  const { res, data } = await fetchJson<Dashboard & { error?: string }>(
    `/api/shipdeals/preorders${stage ? `?stage=${stage}` : ""}`,
  );
  if (!res.ok || !data) {
    throw new Error(
      data?.error ?? (res.status === 503 ? "Connexion impossible, réessayez" : "Chargement impossible"),
    );
  }
  return data;
}

/** Clé d'idempotence d'une réception, fixée à l'ouverture du formulaire. */
function receiptKey() {
  return `rcv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function num(value: string | undefined) {
  const trimmed = (value ?? "").trim();
  return trimmed ? Number(trimmed) : undefined;
}

function text(value: string | undefined) {
  const trimmed = (value ?? "").trim();
  return trimmed || null;
}

export function PreorderSellerDashboard() {
  const router = useRouter();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [lateOnly, setLateOnly] = useState(false);
  const [view, setView] = useState<View>("deals");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [form, setForm] = useState<FormSpec | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [reloadTick, setReloadTick] = useState(0);

  // `loading` est levé par l'appelant (changement d'étape, actualiser) ;
  // l'effet ne fait que lancer la requête et appliquer sa réponse.
  useEffect(() => {
    let cancelled = false;
    fetchDashboard(stage).then(
      (payload) => {
        if (cancelled) return;
        setLoadError(null);
        setData(payload);
        setSelected((prev) => {
          const ids = new Set(payload.deals.map((deal) => deal.id));
          return new Set([...prev].filter((id) => ids.has(id)));
        });
        setLoading(false);
      },
      (cause: unknown) => {
        if (cancelled) return;
        setLoadError(cause instanceof Error ? cause.message : "Chargement impossible");
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [stage, reloadTick]);

  const refresh = useCallback(() => {
    setLoading(true);
    setReloadTick((tick) => tick + 1);
  }, []);

  function filterStage(next: string | null, late = false) {
    setLateOnly(late);
    setView("deals");
    if (next !== stage) {
      setLoading(true);
      setStage(next);
    }
  }

  const deals = useMemo(
    () => (data?.deals ?? []).filter((deal) => !lateOnly || deal.late),
    [data, lateOnly],
  );
  const readyIds = useMemo(
    () =>
      deals
        .filter((deal) => deal.stage === "RECEIVED" && deal.allocatedQty >= deal.quantity)
        .map((deal) => deal.id),
    [deals],
  );
  const selectedReady = readyIds.filter((id) => selected.has(id));
  const dealTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const deal of data?.deals ?? []) {
      map.set(deal.id, `${deal.buyer.name ?? "Acheteur"} · ${deal.quantity} u.`);
    }
    return map;
  }, [data]);

  // ─── actions ───

  async function dealAction(
    deal: DealRow,
    action: string,
    body: Record<string, unknown>,
    success: string,
  ) {
    setBusy(`${deal.id}:${action}`);
    const result = await postPreorder(`/api/shipdeals/${deal.id}/preorder`, { action, ...body });
    setBusy(null);
    const due = result.ok
      ? (result.data as { refundDue?: { deadline?: string } | null }).refundDue
      : null;
    if (due) {
      // annulation enregistrée, mais l'acheteur attend que l'avance revienne
      toast.warning(
        `Annulation enregistrée. Remboursement en attente : rechargez votre portefeuille avant le ${formatDay(due.deadline ?? null) ?? "délai indiqué"}, sinon vos Business seront suspendus.`,
        {
          duration: 12_000,
          action: { label: "Portefeuille", onClick: () => router.push("/wallet") },
        },
      );
      refresh();
      return true;
    }
    if (!result.ok) {
      if (result.code === "SELLER_FUNDS_INSUFFICIENT" || result.code === "REFUND_DUE") {
        toast.error(result.error, {
          duration: 10_000,
          action: { label: "Portefeuille", onClick: () => router.push("/wallet") },
        });
      } else {
        toast.error(result.error);
      }
      return false;
    }
    toast.success(success);
    refresh();
    return true;
  }

  async function supplyAction(
    supply: Supply,
    action: string,
    body: Record<string, unknown>,
    success: (data: Record<string, unknown>) => string,
  ) {
    setBusy(`${supply.id}:${action}`);
    const result = await postPreorder(`/api/shipdeals/supplies/${supply.id}`, { action, ...body });
    setBusy(null);
    if (!result.ok) {
      toast.error(result.error);
      return false;
    }
    toast.success(success(result.data));
    refresh();
    return true;
  }

  async function markReady(ids: string[]) {
    if (!ids.length) return;
    setBusy("ready");
    const result = await postPreorder<{
      ready: string[];
      skipped: { id: string; code: string }[];
    }>("/api/shipdeals/preorders", { action: "ready", dealIds: ids });
    setBusy(null);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const { ready, skipped } = result.data;
    if (ready.length) {
      toast.success(
        ready.length > 1
          ? `${ready.length} colis prêts : acheteurs prévenus`
          : "Colis prêt : acheteur prévenu",
      );
    }
    if (skipped.length) {
      toast.warning(
        `${skipped.length} colis non déclaré${skipped.length > 1 ? "s" : ""} : toutes les unités ne sont pas attribuées`,
      );
    }
    setSelected(new Set());
    refresh();
  }

  async function toggleAutoReady(shop: ShopAccess) {
    setBusy(`${shop.id}:settings`);
    const result = await postPreorder("/api/shipdeals/preorders", {
      action: "settings",
      shopId: shop.id,
      autoReady: !shop.shipDealAutoReady,
    });
    setBusy(null);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(
      shop.shipDealAutoReady
        ? "Déclaration « prêt » manuelle"
        : "Les colis complets seront déclarés prêts automatiquement",
    );
    refresh();
  }

  function askReason(input: {
    title: string;
    description?: string;
    label: string;
    submitLabel: string;
    danger?: boolean;
    run: (reason: string) => Promise<boolean>;
  }) {
    setForm({
      key: nextFormKey(),
      title: input.title,
      description: input.description,
      submitLabel: input.submitLabel,
      danger: input.danger,
      fields: [
        {
          name: "reason",
          label: input.label,
          type: "textarea",
          required: true,
          minLength: 3,
          max: 300,
        },
      ],
      onSubmit: (values) => input.run(values.reason.trim()),
    });
  }

  function openQuote(deal: DealRow) {
    setForm({
      key: nextFormKey(),
      title: "Frais de livraison",
      description: `Adresse : ${deal.fulfillment?.deliveryAddress ?? "—"}. L’acheteur valide le montant avant de payer.`,
      submitLabel: "Envoyer le devis",
      fields: [
        {
          name: "fee",
          label: `Montant (${deal.currency})`,
          type: "text",
          required: true,
          placeholder: "Ex. 5 ou 3,50",
        },
      ],
      onSubmit: async (values) => {
        const amount = Number(values.fee.replace(",", ".").trim());
        if (!Number.isFinite(amount) || amount < 0) {
          toast.error("Montant invalide");
          return false;
        }
        return dealAction(
          deal,
          "quote",
          { feeCents: Math.round(amount * 100) },
          "Devis envoyé à l’acheteur",
        );
      },
    });
  }

  function openCreateSupply(need: Need) {
    const variant = variantLabel(need.optionColor, need.optionSize);
    setForm({
      key: nextFormKey(),
      title: "Lancer un approvisionnement",
      description: `${need.title}${variant ? ` · ${variant}` : ""} — ${need.neededQty} unité(s) attendue(s) par ${need.deals} précommande(s). Les précommandes en attente sont rattachées au lot par ordre de paiement.`,
      submitLabel: "Créer le lot",
      fields: [
        {
          name: "expectedQty",
          label: "Quantité commandée",
          type: "number",
          required: true,
          min: 1,
          max: 100_000,
          initial: String(Math.max(1, need.uncoveredQty || need.neededQty)),
        },
        {
          name: "status",
          label: "État",
          type: "select",
          initial: "ORDERED",
          options: [
            { value: "ORDERED", label: "Commandé au fournisseur" },
            { value: "PLANNED", label: "Prévu (pas encore commandé)" },
          ],
        },
        {
          name: "estimatedAt",
          label: "Disponibilité estimée",
          type: "date",
          hint: "Affichée aux acheteurs. Un report les prévient.",
        },
        { name: "supplierName", label: "Fournisseur", type: "text", max: 120 },
        { name: "supplierRef", label: "Référence fournisseur", type: "text", max: 120 },
        { name: "note", label: "Note interne", type: "textarea", max: 500 },
      ],
      onSubmit: async (values) => {
        setBusy("create-supply");
        const result = await postPreorder<{ linkedDealIds?: string[] }>("/api/shipdeals/supplies", {
          shopId: need.shopId,
          productId: need.productId,
          optionColor: need.optionColor,
          optionSize: need.optionSize,
          expectedQty: num(values.expectedQty),
          status: values.status === "PLANNED" ? "PLANNED" : "ORDERED",
          estimatedAt: fromDateInput(values.estimatedAt),
          supplierName: text(values.supplierName),
          supplierRef: text(values.supplierRef),
          note: text(values.note),
        });
        setBusy(null);
        if (!result.ok) {
          toast.error(result.error);
          return false;
        }
        const linked = result.data.linkedDealIds?.length ?? 0;
        toast.success(
          linked ? `Lot créé · ${linked} précommande(s) rattachée(s)` : "Lot créé",
        );
        setView("supplies");
        refresh();
        return true;
      },
    });
  }

  function openUpdateSupply(supply: Supply) {
    const statusOptions =
      supply.status === "PLANNED"
        ? [
            { value: "", label: "Prévu (inchangé)" },
            { value: "ORDERED", label: "Commandé" },
            { value: "IN_TRANSIT", label: "En transit" },
          ]
        : supply.status === "ORDERED"
          ? [
              { value: "", label: "Commandé (inchangé)" },
              { value: "IN_TRANSIT", label: "En transit" },
            ]
          : null;
    setForm({
      key: nextFormKey(),
      title: "Mettre à jour le lot",
      description: "Un report de date prévient les acheteurs concernés.",
      submitLabel: "Enregistrer",
      fields: [
        ...(statusOptions
          ? [{ name: "status", label: "État", type: "select" as const, options: statusOptions, initial: "" }]
          : []),
        {
          name: "estimatedAt",
          label: "Disponibilité estimée",
          type: "date",
          initial: toDateInput(supply.estimatedAt),
        },
        {
          name: "delayReason",
          label: "Motif du report",
          type: "textarea",
          max: 300,
          hint: "Conseillé si la date recule : il est montré aux acheteurs.",
        },
        {
          name: "expectedQty",
          label: "Quantité commandée",
          type: "number",
          min: 1,
          max: 100_000,
          initial: String(supply.expectedQty),
        },
      ],
      onSubmit: async (values) => {
        const eta = fromDateInput(values.estimatedAt);
        const body: Record<string, unknown> = {};
        if (values.status === "ORDERED" || values.status === "IN_TRANSIT") body.status = values.status;
        if (eta !== (supply.estimatedAt ? fromDateInput(toDateInput(supply.estimatedAt)) : null)) {
          body.estimatedAt = eta;
          body.delayReason = text(values.delayReason);
        }
        const qty = num(values.expectedQty);
        if (qty !== undefined && qty !== supply.expectedQty) body.expectedQty = qty;
        if (!Object.keys(body).length) return true;
        return supplyAction(supply, "update", body, () => "Lot mis à jour");
      },
    });
  }

  function openReceive(supply: Supply) {
    // clé d'idempotence fixée à l'ouverture : un double envoi ne compte qu'une réception
    const idempotencyKey = receiptKey();
    const remaining = Math.max(0, supply.expectedQty - supply.receivedQty);
    setForm({
      key: nextFormKey(),
      title: "Enregistrer une réception",
      description:
        "Laissez « unités conformes » vide si le contrôle se fait plus tard : la réception restera « à contrôler ».",
      submitLabel: "Enregistrer la réception",
      fields: [
        {
          name: "receivedQty",
          label: "Unités reçues",
          type: "number",
          required: true,
          min: 1,
          max: 100_000,
          initial: remaining ? String(remaining) : "",
        },
        { name: "acceptedQty", label: "Unités conformes (contrôlées)", type: "number", min: 0, max: 100_000 },
        { name: "damagedQty", label: "Unités abîmées", type: "number", min: 0, max: 100_000 },
        { name: "note", label: "Note", type: "textarea", max: 500 },
      ],
      onSubmit: (values) => {
        const received = num(values.receivedQty) ?? 0;
        const accepted = num(values.acceptedQty);
        const damaged = num(values.damagedQty);
        if (accepted !== undefined && accepted + (damaged ?? 0) > received) {
          toast.error("Conformes + abîmées dépassent les unités reçues");
          return Promise.resolve(false);
        }
        return supplyAction(
          supply,
          "receive",
          {
            idempotencyKey,
            receivedQty: received,
            acceptedQty: accepted ?? null,
            damagedQty: accepted !== undefined ? (damaged ?? 0) : null,
            note: text(values.note),
          },
          (res) =>
            typeof res.allocated === "number" && res.allocated > 0
              ? `Réception enregistrée · ${res.allocated} unité(s) attribuée(s)`
              : accepted === undefined
                ? "Réception enregistrée · à contrôler"
                : "Réception enregistrée",
        );
      },
    });
  }

  function openVerify(supply: Supply, receipt: Receipt) {
    setForm({
      key: nextFormKey(),
      title: "Contrôler la réception",
      description: `${receipt.receivedQty} unité(s) reçue(s) le ${formatDay(receipt.receivedAt) ?? "—"}. Les unités conformes sont attribuées aux précommandes par ordre de paiement.`,
      submitLabel: "Valider le contrôle",
      fields: [
        {
          name: "acceptedQty",
          label: "Unités conformes",
          type: "number",
          required: true,
          min: 0,
          max: receipt.receivedQty,
          initial: String(receipt.receivedQty),
        },
        { name: "damagedQty", label: "Unités abîmées", type: "number", min: 0, max: receipt.receivedQty },
        { name: "missingQty", label: "Unités manquantes", type: "number", min: 0, max: 100_000 },
        { name: "note", label: "Note", type: "textarea", max: 500 },
      ],
      onSubmit: (values) => {
        const accepted = num(values.acceptedQty) ?? 0;
        const damaged = num(values.damagedQty) ?? 0;
        if (accepted + damaged > receipt.receivedQty) {
          toast.error("Conformes + abîmées dépassent les unités reçues");
          return Promise.resolve(false);
        }
        return supplyAction(
          supply,
          "verify",
          {
            receiptId: receipt.id,
            acceptedQty: accepted,
            damagedQty: damaged,
            missingQty: num(values.missingQty) ?? 0,
            note: text(values.note),
          },
          (res) =>
            typeof res.allocated === "number" && res.allocated > 0
              ? `Contrôle validé · ${res.allocated} unité(s) attribuée(s)`
              : "Contrôle validé",
        );
      },
    });
  }

  function openReleaseStock(supply: Supply) {
    setForm({
      key: nextFormKey(),
      title: "Verser au stock",
      description:
        "Les unités contrôlées non attribuées passent en vente libre (stock du produit).",
      submitLabel: "Verser au stock",
      fields: [
        {
          name: "quantity",
          label: "Unités",
          type: "number",
          required: true,
          min: 1,
          max: supply.unallocatedQty,
          initial: String(supply.unallocatedQty),
        },
      ],
      onSubmit: (values) =>
        supplyAction(
          supply,
          "release_stock",
          { quantity: num(values.quantity) },
          (res) => `${String(res.released ?? values.quantity)} unité(s) versée(s) au stock`,
        ),
    });
  }

  // ─── rendu ───

  if (loading && !data) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-zinc-400" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {loadError ?? "Chargement impossible"}
        <Button variant="outline" size="sm" className="ml-3" onClick={() => void refresh()}>
          Réessayer
        </Button>
      </div>
    );
  }

  const totalOpen = Object.entries(data.counts)
    .filter(([key]) => key !== "COMPLETED" && key !== "REFUNDED")
    .reduce((sum, [, count]) => sum + count, 0);

  const attention = [
    { key: "late", label: "En retard", count: data.attention.late, onClick: () => filterStage(null, true) },
    { key: "receipts", label: "Réceptions à contrôler", count: data.attention.receiptsToCheck, onClick: () => setView("supplies") },
    { key: "ready", label: "Prêts à déclarer", count: data.attention.readyToDeclare, onClick: () => filterStage("RECEIVED") },
    { key: "quote", label: "Livraisons à chiffrer", count: data.attention.deliveryToQuote, onClick: () => filterStage("DELIVERY_REQUESTED") },
    { key: "cancel", label: "Annulations demandées", count: data.attention.cancelRequests, onClick: () => filterStage("CANCEL_REQUESTED") },
  ].filter((item) => item.count > 0);

  const refundsDue = data.refundsDue ?? [];
  const dueTotals = new Map<string, number>();
  for (const row of refundsDue) {
    dueTotals.set(row.currency, (dueTotals.get(row.currency) ?? 0) + (row.sellerAdvanceCents ?? 0));
  }
  const dueDeadline = refundsDue
    .map((row) => row.refundDueDeadline)
    .filter((value): value is string => Boolean(value))
    .sort()[0];

  return (
    <div className="space-y-5">
      {refundsDue.length ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900" role="alert">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            {refundsDue.length > 1
              ? `${refundsDue.length} remboursements en attente`
              : "Remboursement en attente"}
          </p>
          <p className="mt-1 text-xs leading-relaxed">
            Précommande annulée alors que votre portefeuille ne couvrait plus l’avance reçue. Rechargez-le de{" "}
            <strong>
              {[...dueTotals.entries()].map(([currency, cents]) => formatMoney(cents, currency)).join(" + ")}
            </strong>
            {dueDeadline ? (
              <>
                {" "}avant le <strong>{formatDay(dueDeadline)}</strong>
              </>
            ) : null}
            : l’acheteur est alors remboursé automatiquement. D’ici là, retraits, transferts et nouvelles
            précommandes sont bloqués ; passé ce délai, vos Business sont suspendus jusqu’au remboursement.
          </p>
          <ul className="mt-2 space-y-0.5 text-xs">
            {refundsDue.map((row) => (
              <li key={row.id}>
                {row.product.title} · {row.buyer.name ?? "Acheteur"} ·{" "}
                {formatMoney(row.sellerAdvanceCents ?? 0, row.currency)}
                {row.refundDueSuspendedAt ? " · délai dépassé" : ""}
              </li>
            ))}
          </ul>
          <Link
            href="/wallet"
            className="mt-3 inline-flex h-8 items-center rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
          >
            Recharger mon portefeuille
          </Link>
        </div>
      ) : null}

      {/* Accès et réglages par boutique */}
      <div className="space-y-2">
        {data.shops.map((shop) => (
          <div
            key={shop.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-3"
          >
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                {shop.name}
                {shop.verified ? (
                  <span className="rounded-full bg-[#00C853]/15 px-2 py-0.5 text-[10px] font-semibold text-[#00855A]">
                    {trustWords(shop.businessType).verifiedShort}
                  </span>
                ) : null}
              </p>
              {shop.suspendedReason === "PREORDER_REFUND_OVERDUE" ? (
                <p className="mt-0.5 text-xs font-medium text-red-700">
                  Business suspendu : l’argent d’un remboursement client n’a pas été rendu à temps. Il est
                  réactivé dès que l’acheteur est remboursé (voir votre portefeuille).
                </p>
              ) : null}
              {shop.preorderBlock ? (
                <p className="mt-0.5 text-xs text-zinc-500">
                  {shop.preorderBlock === "SHOP_NOT_VERIFIED"
                    ? `${trustWords(shop.businessType).unverifiedShort} : la précommande est réservée aux vendeurs dont l’identité a été contrôlée.`
                    : BLOCK_MESSAGE[shop.preorderBlock]}
                  {shop.preorderBlock === "SHOP_NOT_VERIFIED" ? (
                    <>
                      {" "}
                      <Link href="/shops/kyc" className="font-medium text-[#FF6600] underline-offset-2 hover:underline">
                        Vérifier mon Business
                      </Link>
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-[#00855A]">
                  Précommande active : proposez-la depuis une conversation acheteur.
                </p>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600">
              <input
                type="checkbox"
                className="size-4 accent-[#00C853]"
                checked={shop.shipDealAutoReady}
                disabled={busy === `${shop.id}:settings`}
                onChange={() => void toggleAutoReady(shop)}
              />
              Déclarer prêt automatiquement
            </label>
          </div>
        ))}
      </div>

      {/* À traiter */}
      {attention.length ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {attention.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              className="flex items-center gap-2 rounded-xl border border-[#FF6600]/30 bg-[#FF6600]/5 p-3 text-left transition hover:bg-[#FF6600]/10"
            >
              <AlertTriangle className="size-4 shrink-0 text-[#FF6600]" />
              <span className="min-w-0">
                <span className="block text-lg font-bold leading-none text-zinc-900">{item.count}</span>
                <span className="block truncate text-[11px] text-zinc-600">{item.label}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Vues */}
      <div className="flex items-center gap-2">
        <div className="flex flex-1 rounded-xl bg-zinc-100 p-1">
          {(
            [
              ["deals", `Précommandes${totalOpen ? ` (${totalOpen})` : ""}`],
              ["needs", `Besoins${data.needs.length ? ` (${data.needs.length})` : ""}`],
              ["supplies", "Lots"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              className={cn(
                "flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition sm:text-sm",
                view === key ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label="Actualiser"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
        </Button>
      </div>

      {view === "deals" ? (
        <section className="space-y-3">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            <StageChip
              active={stage === null && !lateOnly}
              label="En cours"
              onClick={() => filterStage(null)}
            />
            {lateOnly ? <StageChip active label="En retard" onClick={() => setLateOnly(false)} /> : null}
            {Object.keys(PREORDER_STAGE_LABEL)
              .filter((key) => (data.counts[key] ?? 0) > 0)
              .map((key) => (
                <StageChip
                  key={key}
                  active={stage === key}
                  label={`${PREORDER_STAGE_LABEL[key]} · ${data.counts[key]}`}
                  onClick={() => filterStage(key)}
                />
              ))}
          </div>

          {readyIds.length ? (
            <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00C853]/40 bg-white/95 p-3 shadow-sm backdrop-blur">
              <label className="flex items-center gap-2 text-sm text-zinc-700">
                <input
                  type="checkbox"
                  className="size-4 accent-[#00C853]"
                  checked={selectedReady.length === readyIds.length}
                  onChange={(event) =>
                    setSelected(event.target.checked ? new Set(readyIds) : new Set())
                  }
                />
                {readyIds.length} colis complet{readyIds.length > 1 ? "s" : ""}
              </label>
              <Button
                className="bg-[#00C853] font-semibold text-black hover:bg-[#00b34a]"
                disabled={busy === "ready" || !selectedReady.length}
                onClick={() => void markReady(selectedReady)}
              >
                {busy === "ready" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  `Marquer prêt et notifier${selectedReady.length ? ` (${selectedReady.length})` : ""}`
                )}
              </Button>
            </div>
          ) : null}

          {!deals.length ? (
            <Empty>
              {stage || lateOnly
                ? "Aucune précommande à cette étape."
                : "Aucune précommande en cours. Proposez une précommande depuis une conversation acheteur."}
            </Empty>
          ) : (
            <ul className="space-y-3">
              {deals.map((deal) => (
                <DealCard
                  key={deal.id}
                  deal={deal}
                  busy={busy}
                  selectable={readyIds.includes(deal.id)}
                  selected={selected.has(deal.id)}
                  onSelect={(checked) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (checked) next.add(deal.id);
                      else next.delete(deal.id);
                      return next;
                    })
                  }
                  onReady={() => void markReady([deal.id])}
                  onUnready={() =>
                    askReason({
                      title: "Remettre en contrôle",
                      description: "Le colis n’est plus déclaré prêt. L’acheteur ne peut plus choisir la remise.",
                      label: "Motif",
                      submitLabel: "Remettre en contrôle",
                      run: (reason) => dealAction(deal, "unready", { reason }, "Colis remis en contrôle"),
                    })
                  }
                  onQuote={() => openQuote(deal)}
                  onResolveCancel={(accept) =>
                    accept
                      ? askReason({
                          title: "Accepter l’annulation",
                          description: refundDescription(deal, "L’acheteur est remboursé sur son portefeuille."),
                          label: "Note pour l’acheteur",
                          submitLabel: "Accepter et rembourser",
                          danger: true,
                          run: (note) =>
                            dealAction(deal, "resolve_cancel", { accept: true, note }, "Annulation acceptée · acheteur remboursé"),
                        })
                      : askReason({
                          title: "Refuser l’annulation",
                          description: "La précommande reprend à l’étape où elle était.",
                          label: "Explication pour l’acheteur",
                          submitLabel: "Refuser la demande",
                          run: (note) =>
                            dealAction(deal, "resolve_cancel", { accept: false, note }, "Demande refusée"),
                        })
                  }
                  onCancel={(unavailable) =>
                    askReason({
                      title: unavailable ? "Produit indisponible" : "Annuler la précommande",
                      description: refundDescription(deal, "L’acheteur est prévenu et remboursé sur son portefeuille."),
                      label: "Motif (montré à l’acheteur)",
                      submitLabel: unavailable ? "Déclarer indisponible" : "Annuler et rembourser",
                      danger: true,
                      run: (reason) =>
                        dealAction(
                          deal,
                          unavailable ? "unavailable" : "cancel",
                          { reason },
                          "Précommande annulée · acheteur remboursé",
                        ),
                    })
                  }
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {view === "needs" ? (
        <section className="space-y-3">
          {!data.needs.length ? (
            <Empty>Aucun produit en attente d’approvisionnement.</Empty>
          ) : (
            <ul className="space-y-3">
              {data.needs.map((need) => {
                const variant = variantLabel(need.optionColor, need.optionSize);
                return (
                  <li
                    key={`${need.productId}#${variant}`}
                    className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-start gap-3">
                      <Thumb src={need.image} alt={need.title} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-zinc-900">{need.title}</p>
                        {variant ? <p className="text-xs text-zinc-600">{variant}</p> : null}
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {need.deals} précommande{need.deals > 1 ? "s" : ""}
                          {need.oldestPaidAt ? ` · la plus ancienne payée le ${formatDay(need.oldestPaidAt)}` : ""}
                          {need.late ? ` · ${need.late} en retard` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                      <Metric label="À fournir" value={need.neededQty} />
                      <Metric label="En route" value={need.incomingQty} />
                      <Metric label="Reçues libres" value={need.unallocatedQty} />
                      <Metric label="Non couvertes" value={need.uncoveredQty} tone={need.uncoveredQty ? "warn" : "ok"} />
                    </div>
                    {need.uncoveredQty > 0 ? (
                      <Button
                        className="mt-3 w-full bg-black font-semibold text-white hover:bg-zinc-800"
                        onClick={() => openCreateSupply(need)}
                      >
                        <Package className="size-4" />
                        Lancer un approvisionnement
                      </Button>
                    ) : (
                      <p className="mt-3 text-center text-xs text-[#00855A]">
                        Besoin couvert par les lots en cours.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {view === "supplies" ? (
        <section className="space-y-3">
          {!data.supplies.length ? (
            <Empty>Aucun lot. Lancez un approvisionnement depuis l’onglet « Besoins ».</Empty>
          ) : (
            <ul className="space-y-3">
              {data.supplies.map((supply) => (
                <SupplyCard
                  key={supply.id}
                  supply={supply}
                  busy={busy}
                  dealTitle={dealTitle}
                  onUpdate={() => openUpdateSupply(supply)}
                  onReceive={() => openReceive(supply)}
                  onVerify={(receipt) => openVerify(supply, receipt)}
                  onAllocate={() =>
                    void supplyAction(supply, "allocate", {}, (res) =>
                      typeof res.allocated === "number" && res.allocated > 0
                        ? `${res.allocated} unité(s) attribuée(s)`
                        : "Aucune précommande en attente pour ce lot",
                    )
                  }
                  onReleaseStock={() => openReleaseStock(supply)}
                  onReleaseAllocation={(allocationId) =>
                    askReason({
                      title: "Désattribuer",
                      description: "Les unités redeviennent libres dans le lot. La précommande repasse en attente d’unités.",
                      label: "Motif",
                      submitLabel: "Désattribuer",
                      danger: true,
                      run: (reason) =>
                        supplyAction(supply, "release_allocation", { allocationId, reason }, () => "Unités désattribuées"),
                    })
                  }
                  onCancel={() =>
                    setForm({
                      key: nextFormKey(),
                      title: "Annuler le lot ?",
                      description: "Les précommandes rattachées repassent en attente d’approvisionnement.",
                      submitLabel: "Annuler le lot",
                      danger: true,
                      fields: [],
                      onSubmit: () => supplyAction(supply, "cancel", {}, () => "Lot annulé"),
                    })
                  }
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <FormDialog spec={form} onClose={() => setForm(null)} />
    </div>
  );
}

function StageChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition",
        active ? "border-black bg-black text-white" : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50",
      )}
    >
      {label}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-500">
      {children}
    </p>
  );
}

function Thumb({ src, alt }: { src: string | null | undefined; alt: string }) {
  return src ? (
    <Image src={src} alt={alt} width={56} height={56} className="size-14 shrink-0 rounded-xl object-cover" unoptimized />
  ) : (
    <div className="size-14 shrink-0 rounded-xl bg-zinc-100" />
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: "warn" | "ok" }) {
  return (
    <div className="rounded-lg bg-zinc-50 px-1 py-2">
      <p
        className={cn(
          "text-base font-bold leading-none",
          tone === "warn" ? "text-[#FF6600]" : tone === "ok" ? "text-[#00855A]" : "text-zinc-900",
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-[10px] leading-tight text-zinc-500">{label}</p>
    </div>
  );
}

function DealCard({
  deal,
  busy,
  selectable,
  selected,
  onSelect,
  onReady,
  onUnready,
  onQuote,
  onResolveCancel,
  onCancel,
}: {
  deal: DealRow;
  busy: string | null;
  selectable: boolean;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onReady: () => void;
  onUnready: () => void;
  onQuote: () => void;
  onResolveCancel: (accept: boolean) => void;
  onCancel: (unavailable: boolean) => void;
}) {
  const stage = deal.stage ?? "SUPPLY_PENDING";
  const variant = variantLabel(deal.optionColor, deal.optionSize);
  const eta = formatDay(deal.estimatedReadyAt);
  const progress = Math.min(100, Math.round((deal.allocatedQty / Math.max(1, deal.quantity)) * 100));
  const orderId = deal.orderId ?? deal.fulfillment?.orderId ?? null;
  const acting = busy?.startsWith(`${deal.id}:`) || busy === "ready";

  return (
    <li className={cn("rounded-2xl border bg-white p-4 shadow-sm", selected ? "border-[#00C853]" : "border-zinc-200")}>
      <div className="flex items-start gap-3">
        {selectable ? (
          <input
            type="checkbox"
            aria-label="Sélectionner"
            className="mt-1 size-4 shrink-0 accent-[#00C853]"
            checked={selected}
            onChange={(event) => onSelect(event.target.checked)}
          />
        ) : null}
        <Thumb src={mediaCoverUrl(deal.product.images)} alt={deal.product.title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate font-medium text-zinc-900">{deal.product.title}</p>
            <PreorderStageBadge stage={stage} className="shrink-0" />
          </div>
          <p className="text-sm text-zinc-600">
            {deal.buyer.name ?? "Acheteur"} · {deal.quantity} u.{variant ? ` · ${variant}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">
            {formatMoney(deal.totalCents, deal.currency)}
            {deal.paidAt ? ` · payée le ${formatDay(deal.paidAt)}` : ""}
            {eta ? ` · prévue le ${eta}` : ""}
          </p>
          {deal.sellerAdvancedAt ? (
            deal.sellerAdvanceReclaimedAt ? (
              <p className="mt-1 text-xs text-zinc-500">
                Avance reprise pour rembourser l’acheteur
              </p>
            ) : (
              <p className="mt-1 inline-flex rounded-full bg-[#00C853]/10 px-2 py-0.5 text-xs font-medium text-[#00873A]">
                {formatMoney(deal.sellerAdvanceCents ?? 0, deal.currency)} reçus sur votre portefeuille
                {(deal.sellerAdvanceFeeCents ?? 0) > 0 ? " · commission déduite" : ""}
              </p>
            )
          ) : null}
        </div>
      </div>

      {["SUPPLY_PENDING", "SUPPLYING", "PARTIALLY_RECEIVED", "RECEIVED"].includes(stage) ? (
        <div className="mt-3">
          <div className="flex justify-between text-[11px] text-zinc-500">
            <span>Unités attribuées</span>
            <span className="font-medium text-zinc-700">
              {deal.allocatedQty} / {deal.quantity}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-100">
            <div className="h-full rounded-full bg-[#00C853]" style={{ width: `${progress}%` }} />
          </div>
        </div>
      ) : null}

      {deal.late ? (
        <p className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700">
          En retard : date estimée dépassée. Mettez à jour le lot pour prévenir l’acheteur.
        </p>
      ) : deal.delayedAt ? (
        <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800">
          Report signalé{deal.delayReason ? ` : ${deal.delayReason}` : ""}
        </p>
      ) : null}

      {deal.fulfillment && ["DELIVERY_REQUESTED", "DELIVERY_FEE_PENDING", "FULFILLMENT_SELECTED"].includes(stage) ? (
        <div className="mt-2 rounded-lg bg-zinc-50 p-2 text-xs text-zinc-600">
          <p className="font-medium text-zinc-800">
            {deal.fulfillment.type === "PICKUP" ? "Retrait au Business" : "Livraison"}
            {deal.fulfillment.feeCents !== null && deal.fulfillment.type === "DELIVERY"
              ? ` · frais ${formatMoney(deal.fulfillment.feeCents, deal.currency)}`
              : ""}
          </p>
          {deal.fulfillment.deliveryAddress ? <p>{deal.fulfillment.deliveryAddress}</p> : null}
          {deal.fulfillment.contactPhone ? <p>Tél. {deal.fulfillment.contactPhone}</p> : null}
        </div>
      ) : null}

      {stage === "CANCEL_REQUESTED" ? (
        <p className="mt-2 rounded-lg bg-[#FF6600]/10 px-2 py-1 text-xs text-[#C24E00]">
          L’acheteur demande l’annulation{deal.cancelReason ? ` : ${deal.cancelReason}` : ""}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {selectable ? (
          <Button
            size="sm"
            className="bg-[#00C853] font-semibold text-black hover:bg-[#00b34a]"
            disabled={acting}
            onClick={onReady}
          >
            Prêt · notifier
          </Button>
        ) : null}
        {stage === "READY" ? (
          <Button size="sm" variant="outline" disabled={acting} onClick={onUnready}>
            Remettre en contrôle
          </Button>
        ) : null}
        {stage === "DELIVERY_REQUESTED" ? (
          <Button
            size="sm"
            className="bg-[#FF6600] font-semibold text-white hover:bg-[#e65c00]"
            disabled={acting}
            onClick={onQuote}
          >
            Chiffrer la livraison
          </Button>
        ) : null}
        {stage === "DELIVERY_FEE_PENDING" ? (
          <span className="inline-flex h-7 items-center text-xs text-zinc-500">
            Devis envoyé · en attente de l’acheteur
          </span>
        ) : null}
        {stage === "CANCEL_REQUESTED" ? (
          <>
            <Button size="sm" variant="outline" disabled={acting} onClick={() => onResolveCancel(false)}>
              Refuser
            </Button>
            <Button
              size="sm"
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={acting}
              onClick={() => onResolveCancel(true)}
            >
              Accepter et rembourser
            </Button>
          </>
        ) : null}
        {orderId ? (
          <Link
            href="/shops/orders"
            className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium"
          >
            Commande de remise
          </Link>
        ) : null}
        {BEFORE_HANDOVER_STAGES.includes(stage) ? (
          <span className="ml-auto flex gap-2">
            {UNAVAILABLE_FROM.includes(stage) ? (
              <Button size="sm" variant="ghost" className="text-zinc-500" disabled={acting} onClick={() => onCancel(true)}>
                Indisponible
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" className="text-red-600" disabled={acting} onClick={() => onCancel(false)}>
              Annuler
            </Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}

function SupplyCard({
  supply,
  busy,
  dealTitle,
  onUpdate,
  onReceive,
  onVerify,
  onAllocate,
  onReleaseStock,
  onReleaseAllocation,
  onCancel,
}: {
  supply: Supply;
  busy: string | null;
  dealTitle: Map<string, string>;
  onUpdate: () => void;
  onReceive: () => void;
  onVerify: (receipt: Receipt) => void;
  onAllocate: () => void;
  onReleaseStock: () => void;
  onReleaseAllocation: (allocationId: string) => void;
  onCancel: () => void;
}) {
  const variant = variantLabel(supply.optionColor, supply.optionSize);
  const open = OPEN_SUPPLY.includes(supply.status);
  const pending = supply.receipts.filter((receipt) => receipt.status === "PENDING_CHECK");
  const acting = busy?.startsWith(`${supply.id}:`) ?? false;
  const eta = formatDay(supply.estimatedAt);

  return (
    <li className={cn("rounded-2xl border bg-white p-4 shadow-sm", supply.status === "CANCELLED" ? "border-zinc-100 opacity-70" : "border-zinc-200")}>
      <div className="flex items-start gap-3">
        <Thumb src={mediaCoverUrl(supply.product.images)} alt={supply.product.title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate font-medium text-zinc-900">{supply.product.title}</p>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                supply.status === "RECEIVED"
                  ? "bg-[#00C853]/15 text-[#00855A]"
                  : supply.status === "CANCELLED"
                    ? "bg-zinc-100 text-zinc-500"
                    : "bg-sky-100 text-sky-700",
              )}
            >
              {SUPPLY_STATUS_LABEL[supply.status] ?? supply.status}
            </span>
          </div>
          {variant ? <p className="text-xs text-zinc-600">{variant}</p> : null}
          <p className="mt-0.5 text-xs text-zinc-500">
            {supply.supplierName ? `${supply.supplierName}${supply.supplierRef ? ` (${supply.supplierRef})` : ""} · ` : ""}
            {supply.linkedDeals} précommande{supply.linkedDeals > 1 ? "s" : ""}
            {eta ? ` · prévu le ${eta}` : ""}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        <Metric label="Commandées" value={supply.expectedQty} />
        <Metric label="Reçues" value={supply.receivedQty} />
        <Metric label="Attribuées" value={supply.allocatedQty} />
        <Metric label="Libres" value={supply.unallocatedQty} tone={supply.unallocatedQty ? "warn" : undefined} />
      </div>
      {supply.damagedQty || supply.releasedToStockQty ? (
        <p className="mt-2 text-xs text-zinc-500">
          {supply.damagedQty ? `${supply.damagedQty} abîmée(s)` : ""}
          {supply.damagedQty && supply.releasedToStockQty ? " · " : ""}
          {supply.releasedToStockQty ? `${supply.releasedToStockQty} versée(s) au stock` : ""}
        </p>
      ) : null}

      {pending.length ? (
        <ul className="mt-3 space-y-2">
          {pending.map((receipt) => (
            <li key={receipt.id} className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
              <span>
                {receipt.receivedQty} unité(s) reçue(s) le {formatDay(receipt.receivedAt)} · à contrôler
              </span>
              <Button size="sm" className="bg-black text-white hover:bg-zinc-800" disabled={acting} onClick={() => onVerify(receipt)}>
                Contrôler
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {supply.allocations.length ? (
        <details className="mt-3 rounded-lg border border-zinc-100 p-2 text-xs">
          <summary className="cursor-pointer font-medium text-zinc-700">
            {supply.allocations.length} attribution{supply.allocations.length > 1 ? "s" : ""}
          </summary>
          <ul className="mt-2 space-y-1.5">
            {supply.allocations.map((allocation) => (
              <li key={allocation.id} className="flex items-center justify-between gap-2">
                <span className="text-zinc-600">
                  {dealTitle.get(allocation.shipDealId) ?? "Précommande"} · {allocation.quantity} u.
                </span>
                <button
                  type="button"
                  className="text-red-600 hover:underline disabled:opacity-50"
                  disabled={acting}
                  onClick={() => onReleaseAllocation(allocation.id)}
                >
                  Désattribuer
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {supply.status !== "CANCELLED" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {open ? (
            <>
              <Button size="sm" className="bg-[#00C853] font-semibold text-black hover:bg-[#00b34a]" disabled={acting} onClick={onReceive}>
                Réception
              </Button>
              <Button size="sm" variant="outline" disabled={acting} onClick={onUpdate}>
                Mettre à jour
              </Button>
            </>
          ) : null}
          {supply.unallocatedQty > 0 ? (
            <>
              <Button size="sm" variant="outline" disabled={acting} onClick={onAllocate}>
                Attribuer
              </Button>
              <Button size="sm" variant="outline" disabled={acting} onClick={onReleaseStock}>
                Verser au stock
              </Button>
            </>
          ) : null}
          {open && supply.receivedQty === 0 ? (
            <Button size="sm" variant="ghost" className="ml-auto text-red-600" disabled={acting} onClick={onCancel}>
              Annuler le lot
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
