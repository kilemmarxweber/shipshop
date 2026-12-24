"use client";

/** Missions en cours : affecter, transférer, séparer ou regrouper (équipe, ou société). */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PageLoader } from "@/components/page-loader";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";

type Mission = {
  id: string;
  reference: string;
  order: string | null;
  kind: "DELIVERY" | "COLLECT";
  statusLabel: string;
  city: string | null;
  courier: { id: string; name: string; phone: string } | null;
  feeCents: number;
  currency: string;
  shops: { id: string; name: string }[];
  parcels: { id: string; title: string; shopId: string; pickedUp: boolean }[];
  history: { courier: string; from: string; to: string | null; end: string | null; reason?: string | null }[];
};
type Listing = { missions: Mission[]; couriers: { id: string; name: string; team: string }[] };

const END_LABEL: Record<string, string> = { REASSIGNED: "remplacé", REFUSED: "a refusé", TRANSFERRED: "transfert" };
const SELECT = "h-10 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-sm";

export function MissionsPanel({ companyId }: { companyId?: string }) {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";

  const load = useCallback(async () => {
    const { res, data: body } = await fetchJson<Listing & { error?: string }>(`/api/missions${query}`, {
      cache: "no-store",
    });
    if (!res.ok || !body?.missions) return setError(body?.error ?? "Missions indisponibles");
    setError(null);
    setData(body);
  }, [query]);

  useEffect(() => {
    const start = () => void load();
    start();
  }, [load]);

  async function run(mission: Mission, body: object, done: string) {
    const { res, data: answer } = await fetchJson<{ error?: string }>(`/api/missions/${mission.id}${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) toast.error(answer?.error ?? "Action impossible");
    else toast.success(done);
    await load();
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (!data) return <PageLoader />;
  if (!data.missions.length) return <p className="text-sm text-muted-foreground">Aucune mission en cours.</p>;
  return (
    <ul className="space-y-3">
      {data.missions.map((mission) => (
        <MissionRow
          key={mission.id}
          mission={mission}
          couriers={data.couriers}
          others={data.missions.filter(
            (row) =>
              row.id !== mission.id &&
              row.order !== null &&
              row.order === mission.order &&
              row.kind === "DELIVERY" &&
              row.courier,
          )}
          team={!companyId}
          onRun={(body, done) => run(mission, body, done)}
        />
      ))}
    </ul>
  );
}

function MissionRow({
  mission,
  couriers,
  others,
  team,
  onRun,
}: {
  mission: Mission;
  couriers: Listing["couriers"];
  others: Mission[];
  team: boolean;
  onRun: (body: object, done: string) => Promise<void>;
}) {
  const [courierId, setCourierId] = useState("");
  const [shopId, setShopId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const hasReason = reason.trim().length >= 3;
  const moving = mission.parcels.some((parcel) => parcel.pickedUp);
  const act = async (body: object, done: string) => {
    setBusy(true);
    await onRun(body, done);
    setBusy(false);
    setCourierId("");
    setReason("");
  };

  return (
    <li className="space-y-2 rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-heading font-bold">
          {mission.kind === "COLLECT" ? "Collecte" : "Mission"} {mission.reference}
        </p>
        <p className="text-xs font-semibold text-muted-foreground">{mission.statusLabel}</p>
      </div>
      <p className="text-muted-foreground">
        {[mission.order, mission.city, formatMoney(mission.feeCents, mission.currency)].filter(Boolean).join(" · ")}
      </p>
      <p>
        {mission.shops.map((shop) => shop.name).join(" → ")} ·{" "}
        {mission.courier ? `${mission.courier.name} (${mission.courier.phone})` : "sans livreur"}
      </p>
      <ul className="text-xs text-muted-foreground">
        {mission.parcels.map((parcel) => (
          <li key={parcel.id}>
            {parcel.title}
            {parcel.pickedUp ? " · chez le livreur" : ""}
          </li>
        ))}
      </ul>
      {mission.history.length > 1 ? (
        <p className="text-xs text-muted-foreground">
          Historique :{" "}
          {mission.history
            .map(
              (turn) =>
                `${turn.courier}${turn.reason ? ` — ${turn.reason}` : ""}${turn.end ? ` (${END_LABEL[turn.end] ?? turn.end})` : ""}`,
            )
            .join(" → ")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Livreur"
          className={SELECT}
          value={courierId}
          onChange={(event) => setCourierId(event.target.value)}
        >
          <option value="">Choisir un livreur…</option>
          {couriers
            .filter((courier) => courier.id !== mission.courier?.id)
            .map((courier) => (
              <option key={courier.id} value={courier.id}>
                {courier.name} · {courier.team}
              </option>
            ))}
        </select>
        <input
          aria-label="Motif du changement"
          placeholder="Motif (obligatoire)"
          className={SELECT}
          value={reason}
          maxLength={300}
          onChange={(event) => setReason(event.target.value)}
        />
        <Button
          className="min-h-10"
          disabled={busy || !courierId || !hasReason}
          onClick={() =>
            void act(
              { action: "assign", courierId, reason },
              moving ? "Transfert demandé : le nouveau livreur scanne le colis" : "Mission confiée",
            )
          }
        >
          {mission.courier ? (moving ? "Transférer" : "Changer") : "Affecter"}
        </Button>
      </div>

      {mission.kind === "DELIVERY" && mission.shops.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Boutique à séparer"
            className={SELECT}
            value={shopId}
            onChange={(event) => setShopId(event.target.value)}
          >
            <option value="">Séparer une boutique…</option>
            {mission.shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            className="min-h-10"
            disabled={busy || !shopId || !courierId || !hasReason}
            onClick={() => void act({ action: "split", shopId, courierId, reason }, "Boutique confiée à un autre livreur")}
          >
            Séparer
          </Button>
        </div>
      ) : null}

      {team && mission.kind === "DELIVERY" && !moving && others.length ? (
        <div className="flex flex-wrap gap-2">
          {others.map((other) => (
            <Button
              key={other.id}
              variant="outline"
              className="min-h-10"
              disabled={busy}
              onClick={() => void act({ action: "merge", intoId: other.id }, "Missions regroupées")}
            >
              Regrouper avec {other.courier!.name}
            </Button>
          ))}
        </div>
      ) : null}

      {team && mission.kind === "COLLECT" && !moving ? (
        <Button
          variant="outline"
          className="min-h-10"
          disabled={busy}
          onClick={() => {
            if (window.confirm("Annuler la collecte et rembourser son prix ? Chaque boutique expédiera de son côté.")) {
              void act({ action: "cancel" }, "Collecte annulée et remboursée");
            }
          }}
        >
          Annuler la collecte
        </Button>
      ) : null}
    </li>
  );
}
