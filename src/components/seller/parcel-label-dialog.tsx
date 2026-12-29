"use client";

import { ShipButton } from "@/components/ship-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { fetchJson } from "@/lib/fetch-json";
import { escapeHtml } from "@/lib/html-escape";
import { qrSvgMarkup } from "@/lib/qr-svg";
import { Loader2, PackageCheck, Printer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Label = {
  code: string;
  qrPayload: string;
  readyAt: string | null;
  scannedAt: string | null;
};

type LabelResponse = {
  label: Label | null;
  canPrepare: boolean;
  blocker: string | null;
  hasCourier: boolean;
  courierWithoutApp?: boolean;
  pickedUp?: boolean;
  returned?: boolean;
};

const FAILED = "Étiquette impossible. Réessaie.";
const BLOCKER_TEXT: Record<string, string> = {
  ALREADY_PICKED_UP: "Le colis a déjà été récupéré.",
  ORDER_CANCELLED: "Commande annulée.",
  NOT_DELIVERY: "Cette commande n’est pas une livraison.",
};

export type ParcelLabelOrder = { id: string; productTitle: string; shopName?: string | null };

const time = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "short",
  });

/** Imprime l'étiquette seule : cadre caché, retiré après l'impression. */
function printLabel(order: ParcelLabelOrder, label: Label) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>etiquette-${escapeHtml(label.code)}</title><style>
    @page { size: A4; margin: 18mm; }
    body { font-family: -apple-system, Roboto, Arial, sans-serif; color: #000; margin: 0; }
    .label { width: 90mm; border: 0.6mm dashed #000; border-radius: 4mm; padding: 6mm; text-align: center; }
    .brand { font-weight: 800; font-size: 14pt; letter-spacing: 0.5pt; }
    .code { font-family: "Courier New", monospace; font-weight: 800; font-size: 20pt; letter-spacing: 2pt; margin-top: 3mm; }
    .muted { font-size: 9pt; color: #333; margin-top: 2mm; }
  </style></head><body><div class="label">
    <div class="brand">Kwetu Shop · ShipDelivery</div>
    <div style="margin-top:4mm">${qrSvgMarkup(label.qrPayload, "60mm")}</div>
    <div class="code">${escapeHtml(label.code)}</div>
    <div class="muted">${escapeHtml(order.productTitle)}</div>
    ${order.shopName ? `<div class="muted">${escapeHtml(order.shopName)}</div>` : ""}
  </div></body></html>`;
  frame.onload = () => {
    const view = frame.contentWindow;
    if (!view) return;
    view.onafterprint = () => frame.remove();
    view.focus();
    view.print();
  };
  document.body.append(frame);
}

/**
 * Étiquette ShipDelivery côté boutique : QR dessiné dans le navigateur (le
 * jeton ne part vers aucun service tiers) et référence de secours. Le livreur
 * assigné la scanne au retrait.
 */
export function ParcelLabelDialog({
  order,
  onClose,
}: {
  order: ParcelLabelOrder | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={order !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-[20px] p-5">
        <DialogTitle className="pr-8 text-xl font-extrabold">Étiquette du colis</DialogTitle>
        <DialogDescription className="-mt-2 line-clamp-2">{order?.productTitle}</DialogDescription>
        {order ? <LabelBody key={order.id} order={order} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function LabelBody({ order }: { order: ParcelLabelOrder }) {
  const [data, setData] = useState<LabelResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState("");
  const url = `/api/orders/${order.id}/parcel-label`;

  const load = useCallback(async () => {
    const { res, data: next } = await fetchJson<LabelResponse>(url, { cache: "no-store" });
    if (res.ok && next) {
      setData(next);
      setFailed(false);
    } else setFailed(true);
  }, [url]);

  // Suit le scan du livreur pendant que la fiche est ouverte.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    refresh();
    const timer = window.setInterval(refresh, 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function markReady() {
    setBusy(true);
    const { res, data: next } = await fetchJson<{ label?: Label; hasCourier?: boolean; code?: string }>(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ready: true }),
      },
    );
    setBusy(false);
    if (!res.ok || !next?.label) {
      toast.error(BLOCKER_TEXT[next?.code ?? ""] ?? FAILED);
      void load();
      return;
    }
    setData({
      canPrepare: true,
      blocker: null,
      label: next.label,
      hasCourier: Boolean(next.hasCourier),
    });
  }

  /** Livreur sans l'application : la référence lue sur le colis fait foi. */
  async function handoff(direction: "out" | "back") {
    setBusy(true);
    const { res, data: next } = await fetchJson<{ error?: string }>(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handoff: direction, scan: scan.trim() }),
    });
    setBusy(false);
    if (!res.ok) toast.error(next?.error ?? FAILED);
    else setScan("");
    void load();
  }

  if (!data) {
    return failed ? (
      <>
        <p role="alert" className="text-sm text-live">{FAILED}</p>
        <ShipButton label="Réessayer" variant="ghost" onClick={() => void load()} />
      </>
    ) : (
      <Loader2 className="mx-auto my-8 size-7 animate-spin text-primary" aria-label="Chargement" />
    );
  }

  const { label } = data;
  const ready = (
    <ShipButton
      label="Marquer le colis prêt"
      variant="green"
      icon={PackageCheck}
      busy={busy}
      onClick={() => void markReady()}
    />
  );

  if (!label) {
    return data.canPrepare ? (
      <>
        <p className="text-sm leading-5">
          Quand le colis est emballé, marque-le prêt. Le livreur scannera ce QR au retrait.
        </p>
        {ready}
      </>
    ) : (
      <p className="text-sm text-muted-foreground">{BLOCKER_TEXT[data.blocker ?? ""] ?? FAILED}</p>
    );
  }

  return (
    <>
      <div className="flex flex-col items-center gap-1 rounded-2xl bg-white p-4 text-black">
        <span
          role="img"
          aria-label="QR de l’étiquette du colis"
          dangerouslySetInnerHTML={{ __html: qrSvgMarkup(label.qrPayload, "220") }}
        />
        <p className="font-mono text-xl font-extrabold tracking-[0.12em] select-all">{label.code}</p>
        <p className="text-xs text-neutral-600">Référence de secours</p>
      </div>
      {label.scannedAt ? (
        <p className="text-center text-sm font-bold text-trust">
          Récupéré par le livreur à {time(label.scannedAt)}
        </p>
      ) : label.readyAt ? (
        <p className="text-center text-sm font-bold text-trust">Prêt depuis {time(label.readyAt)}</p>
      ) : (
        ready
      )}
      {!data.hasCourier && !label.scannedAt ? (
        <p className="text-center text-[13px] text-muted-foreground">
          Pas encore de livreur : il verra le colis prêt dès son affectation.
        </p>
      ) : null}
      {data.courierWithoutApp && label.readyAt && !data.returned ? (
        <>
          <p className="text-sm leading-5">
            {data.pickedUp
              ? "Le livreur a le colis. S’il le rapporte, saisis la référence collée dessus."
              : "Livreur sans l’application : quand tu lui donnes le colis, saisis la référence collée dessus."}
          </p>
          <input
            value={scan}
            onChange={(event) => setScan(event.target.value)}
            placeholder="SS-XXXX-XXXX"
            aria-label="Référence de l’étiquette"
            className="h-11 w-full rounded-xl border border-border bg-background px-3 font-mono uppercase"
          />
          <ShipButton
            label={data.pickedUp ? "Colis rapporté" : "Remettre au livreur"}
            variant="green"
            icon={PackageCheck}
            busy={busy}
            disabled={!scan.trim()}
            onClick={() => void handoff(data.pickedUp ? "back" : "out")}
          />
        </>
      ) : null}
      <ShipButton
        label="Imprimer l’étiquette"
        variant="ghost"
        icon={Printer}
        onClick={() => printLabel(order, label)}
      />
      <p className="text-center text-xs text-muted-foreground">
        Montre ce QR seulement au livreur qui récupère le colis.
      </p>
    </>
  );
}
