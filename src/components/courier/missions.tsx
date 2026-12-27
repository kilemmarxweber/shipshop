"use client";

/** Missions, collectes entre boutiques et colis à reprendre : au-dessus des courses. */
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { qrSvgMarkup } from "@/lib/qr-svg";
import { cn, formatMoney } from "@/lib/utils";

export type CourierMission = {
  id: string;
  reference: string;
  statusLabel: string;
  jobIds: string[];
  shops: string[];
  canAccept: boolean;
  canRefuse: boolean;
  canCede?: boolean;
  offered?: boolean;
};

export type CourierOffer = {
  id: string;
  shops: string[];
  destination: string | null;
  distanceKm: number | null;
  etaMinutes: number | null;
  gainCents: number;
  currency: string;
  expiresAt: string;
};

export type CourierCollect = {
  id: string;
  reference: string;
  statusLabel: string;
  gainCents: number;
  currency: string;
  qrPayload: string | null;
  stops: { shopId: string; name: string; lat: number; lng: number; deposit: boolean; parcels: number; ready: number; collected: number }[];
  canAccept: boolean;
  canRefuse: boolean;
};

type RunPlace = { client: boolean; name: string; address: string | null; lat: number; lng: number; phone: string | null };

/** Article rapporté ou livré à nouveau après un signalement : trajet payé par le client. */
export type CourierRun = {
  id: string;
  reference: string;
  kind: "ISSUE_BACK" | "ISSUE_AGAIN";
  product: string;
  statusLabel: string;
  picked: boolean;
  from: RunPlace;
  to: RunPlace;
  gainCents: number;
  currency: string;
  needsCode: boolean;
  canAccept: boolean;
  canRefuse: boolean;
};

export type CourierTransfer = {
  orderId: string;
  title: string;
  shop: string;
  from: string;
  phone: string | null;
  lat: number | null;
  lng: number | null;
};

const CARD = "space-y-2 rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card p-4 text-sm";
const mapUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;

/** Accepter ou refuser, pour toute la mission. */
function Decision({ id, canAccept, canRefuse, onDone }: { id: string; canAccept: boolean; canRefuse: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function send(action: "accept" | "refuse") {
    if (action === "refuse" && !window.confirm("Refuser cette mission ? Elle sera confiée à un autre livreur.")) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/courier/missions/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(false);
    if (!res.ok) return void toast.error(data?.error ?? "Action impossible");
    toast.success(action === "accept" ? "Mission acceptée" : "Mission refusée");
    onDone();
  }
  if (!canAccept && !canRefuse) return null;
  return (
    <div className="flex gap-2">
      {canAccept ? (
        <Button className="min-h-11 flex-1" disabled={busy} onClick={() => void send("accept")}>
          Accepter
        </Button>
      ) : null}
      {canRefuse ? (
        <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => void send("refuse")}>
          Refuser
        </Button>
      ) : null}
    </div>
  );
}

export function MissionCard({ mission, onDone }: { mission: CourierMission; onDone: () => void }) {
  return (
    <div className={CARD}>
      <p className="font-heading text-base font-extrabold">Mission {mission.reference}</p>
      <p className="text-muted-foreground">
        {mission.statusLabel} · {mission.shops.join(" → ")} → client
      </p>
      <Decision id={mission.id} canAccept={mission.canAccept} canRefuse={mission.canRefuse} onDone={onDone} />
      {mission.offered ? (
        <p className="font-bold text-amber-600 dark:text-amber-400">
          Proposée à un autre livreur : elle reste la vôtre tant qu’il n’a pas accepté.
        </p>
      ) : null}
      {mission.canCede ? <CedeButton id={mission.id} onDone={onDone} /> : null}
    </div>
  );
}

/** Colis pas retiré à temps : le livreur peut passer la main. */
function CedeButton({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function cede() {
    if (!window.confirm("Céder cette course à un autre livreur ?")) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string; offered?: boolean }>(`/api/courier/missions/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cede" }),
    });
    setBusy(false);
    if (!res.ok) return void toast.error(data?.error ?? "Action impossible");
    if (data?.offered) toast.success("Course proposée à un autre livreur");
    else toast.error("Aucun livreur disponible : la course reste la vôtre");
    onDone();
  }
  return (
    <Button variant="outline" className="min-h-11 w-full" disabled={busy} onClick={() => void cede()}>
      Céder la course
    </Button>
  );
}

export function OfferCard({ offer, paidToCompany, onDone }: { offer: CourierOffer; paidToCompany: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function answer(action: "accept" | "decline") {
    if (action === "decline" && !(await askConfirm({ title: "Laisser cette course ?", confirmLabel: "Laisser" }))) return;
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string }>(`/api/courier/offers/${offer.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(false);
    if (!res.ok) toast.error(data?.error ?? "Action impossible");
    else toast.success(action === "accept" ? "La course est à vous" : "Proposition refusée");
    onDone();
  }
  return (
    <div className={CARD}>
      <p className="font-heading text-base font-extrabold">Course à reprendre</p>
      <p className="text-muted-foreground">
        {offer.shops.join(" → ")} → {offer.destination ?? "client"}
        {offer.distanceKm != null ? ` · ${offer.distanceKm} km` : ""}
        {offer.etaMinutes != null ? ` · ${offer.etaMinutes} min` : ""}
        {paidToCompany ? "" : ` · Gain ${formatMoney(offer.gainCents, offer.currency)}`}
      </p>
      <div className="flex gap-2">
        <Button className="min-h-11 flex-1" disabled={busy} onClick={() => void answer("accept")}>
          Prendre la course
        </Button>
        <Button variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => void answer("decline")}>
          Laisser
        </Button>
      </div>
    </div>
  );
}

export function CollectCard({
  collect,
  paidToCompany,
  onScan,
  onDone,
}: {
  collect: CourierCollect;
  paidToCompany: boolean;
  onScan: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const next =
    collect.stops.find((stop) => !stop.deposit && stop.collected < stop.parcels) ?? collect.stops.find((stop) => stop.deposit);
  return (
    <div className={CARD}>
      <p className="font-heading text-base font-extrabold">Collecte {collect.reference}</p>
      <p className="text-muted-foreground">
        {collect.statusLabel}
        {paidToCompany ? "" : ` · Gain ${formatMoney(collect.gainCents, collect.currency)}`}
      </p>
      <ul className="space-y-1">
        {collect.stops.map((stop) => (
          <li
            key={stop.shopId}
            className={cn(!stop.deposit && stop.collected === stop.parcels ? "text-trust" : "text-muted-foreground")}
          >
            {stop.deposit
              ? `Puis tout déposer chez ${stop.name}`
              : `${stop.name} · ${stop.collected}/${stop.parcels} colis pris${stop.ready < stop.parcels ? " · pas encore prêt" : ""}`}
          </li>
        ))}
      </ul>
      <Decision id={collect.id} canAccept={collect.canAccept} canRefuse={collect.canRefuse} onDone={onDone} />
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 flex-1" onClick={onScan}>
          Scanner un colis
        </Button>
        {next ? (
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border font-medium" href={mapUrl(next.lat, next.lng)} target="_blank" rel="noreferrer">
            Itinéraire
          </a>
        ) : null}
        {collect.qrPayload ? (
          <Button variant="outline" className="min-h-11 flex-1" onClick={() => setOpen((on) => !on)}>
            {open ? "Masquer mon QR" : "Mon QR (boutique)"}
          </Button>
        ) : null}
      </div>
      {open && collect.qrPayload ? (
        <div
          role="img"
          aria-label="QR de collecte"
          className="mx-auto w-fit overflow-hidden rounded-xl"
          dangerouslySetInnerHTML={{ __html: qrSvgMarkup(collect.qrPayload, "220px") }}
        />
      ) : null}
    </div>
  );
}

export function RunCard({ run, paidToCompany, onDone }: { run: CourierRun; paidToCompany: boolean; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const next = run.picked ? run.to : run.from;
  async function submit() {
    if (!code.trim()) return void toast.error(`Demandez le code ${next.client ? "au client" : "à la boutique"}`);
    setBusy(true);
    const { res, data } = await fetchJson<{ error?: string; step?: string }>(`/api/courier/missions/${run.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "code", code }),
    });
    setBusy(false);
    if (!res.ok) return void toast.error(data?.error ?? "Code non reconnu");
    toast.success(data?.step === "PICKED" ? "Article pris : en route" : "Article remis : course terminée");
    setCode("");
    onDone();
  }
  return (
    <div className={CARD}>
      <p className="font-heading text-base font-extrabold">
        {run.kind === "ISSUE_BACK" ? "Article à rapporter" : "Article à livrer à nouveau"}
      </p>
      <p className="text-muted-foreground">
        {run.product} · {run.statusLabel}
        {paidToCompany ? "" : ` · Gain ${formatMoney(run.gainCents, run.currency)}`}
      </p>
      <ol className="space-y-1">
        {[run.from, run.to].map((stop, index) => (
          <li key={index} className={cn(index === 0 && run.picked ? "text-trust" : "text-muted-foreground")}>
            {index === 0 ? (run.picked ? "Pris chez " : "À prendre chez ") : "À remettre chez "}
            <span className="font-semibold text-foreground">{stop.client ? `${stop.name} (client)` : stop.name}</span>
            {stop.address ? `, ${stop.address}` : ""}
          </li>
        ))}
      </ol>
      <Decision id={run.id} canAccept={run.canAccept} canRefuse={run.canRefuse} onDone={onDone} />
      {run.needsCode ? (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder={`Code ${next.client ? "du client" : "de la boutique"}`}
            aria-label={`Code ${next.client ? "du client" : "de la boutique"}`}
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={9}
            className="h-11 min-w-0 flex-1 font-mono tracking-widest"
          />
          <Button type="submit" className="min-h-11" disabled={busy}>
            {run.picked ? "Remis" : "J’ai l’article"}
          </Button>
        </form>
      ) : (
        <p className="font-bold">
          Remettez l’article à {run.to.name}, qui confirme la réception dans sa messagerie, devant vous.
        </p>
      )}
      <div className="flex gap-2">
        <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border font-medium" href={mapUrl(next.lat, next.lng)} target="_blank" rel="noreferrer">
          Itinéraire
        </a>
        {next.phone ? (
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border font-medium" href={`tel:${next.phone}`}>
            Appeler
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function TransferCard({ transfer, onScan }: { transfer: CourierTransfer; onScan: () => void }) {
  return (
    <div className={CARD}>
      <p className="font-heading text-base font-extrabold">Colis à reprendre</p>
      <p className="text-muted-foreground">
        {transfer.title} ({transfer.shop}) est chez {transfer.from}. Retrouvez-le et scannez l’étiquette : le colis passe
        alors sous votre responsabilité.
      </p>
      <div className="flex gap-2">
        <Button className="min-h-11 flex-1" onClick={onScan}>
          Scanner
        </Button>
        {transfer.phone ? (
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border font-medium" href={`tel:${transfer.phone}`}>
            Appeler
          </a>
        ) : null}
        {transfer.lat != null && transfer.lng != null ? (
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border font-medium" href={mapUrl(transfer.lat, transfer.lng)} target="_blank" rel="noreferrer">
            Itinéraire
          </a>
        ) : null}
      </div>
    </div>
  );
}
