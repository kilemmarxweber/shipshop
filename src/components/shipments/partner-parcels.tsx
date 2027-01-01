"use client";

import { ChevronRight, Package } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { WorkTabs } from "@/components/deliveries/tabs";
import { EmptyState, ErrorState, Loading, Muted } from "@/components/shop-users/ui";
import { fetchJson } from "@/lib/fetch-json";
import { SHIPMENT_STATUS_LABEL, type ShipmentStatus, type ShipmentView } from "@/lib/shipments/rules";
import { useResource } from "@/lib/use-resource";
import { cn } from "@/lib/utils";

type Answer = {
  shipments: ShipmentView[];
  depots: { id: string; city: string; address: string; phone: string | null }[];
  error?: string;
};

const SCOPES = [
  { key: "open", label: "En cours" },
  { key: "done", label: "Terminés" },
] as const;

/** Ce que le partenaire doit faire ensuite. */
const NEXT: Partial<Record<ShipmentStatus, string>> = {
  ARRIVED: "À récupérer chez le transporteur",
  TO_DELIVER: "Choisir un livreur",
};
const GROUPS: { title: string; statuses: ShipmentStatus[] }[] = [
  { title: "À faire", statuses: ["TO_DELIVER", "ARRIVED"] },
  { title: "Attendus", statuses: ["IN_TRANSIT"] },
  { title: "À remettre au client", statuses: ["AT_PARTNER"] },
  { title: "Chez un livreur", statuses: ["DELIVERING"] },
];

async function load(companyId: string, scope: string) {
  const { res, data } = await fetchJson<Answer>(
    `/api/partners/${encodeURIComponent(companyId)}/shipments?scope=${scope}`,
    { cache: "no-store" },
  );
  if (!res.ok || !data) throw new Error(data?.error ?? "Pas de connexion. Réessaie dans un instant.");
  return data;
}

/** Colis venus d'autres villes, confiés à ce partenaire. */
export function PartnerParcels({ companyId }: { companyId: string }) {
  const [scope, setScope] = useState<(typeof SCOPES)[number]["key"]>("open");
  const list = useResource(`parcels:${companyId}:${scope}`, () => load(companyId, scope));
  const { reload } = list;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") reload();
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);

  if (!list.data) {
    return list.loading ? <Loading /> : <ErrorState message={list.error ?? "Chargement impossible"} onRetry={list.retry} />;
  }
  const { shipments, depots } = list.data;
  if (depots.length === 0 && shipments.length === 0 && scope === "open") {
    return (
      <EmptyState
        icon={Package}
        title="Pas encore de point de retrait"
        body="L’équipe Kuetu Shop peut vous confier les colis qui arrivent d’autres villes : contactez-la pour ouvrir un point de retrait."
      />
    );
  }
  const groups =
    scope === "open" ? GROUPS : [{ title: "", statuses: ["RECEIVED", "CANCELLED"] as ShipmentStatus[] }];
  return (
    <>
      {depots.map((depot) => (
        <Muted key={depot.id}>
          Point de retrait à {depot.city} : {depot.address}
        </Muted>
      ))}
      <WorkTabs label="Colis" options={SCOPES} value={scope} onChange={setScope} />
      {shipments.length === 0 ? (
        <EmptyState
          icon={Package}
          title={scope === "open" ? "Aucun colis en cours" : "Aucun colis terminé"}
          body={scope === "open" ? "Les colis en route vers votre ville apparaissent ici." : undefined}
        />
      ) : null}
      {groups.map(({ title, statuses }) => {
        const rows = shipments.filter((row) => statuses.includes(row.status));
        if (rows.length === 0) return null;
        return (
          <section key={title} aria-label={title || "Terminés"} className="space-y-2">
            {title ? (
              <h2 className="text-sm font-extrabold">
                {title} <span className="text-muted-foreground">({rows.length})</span>
              </h2>
            ) : null}
            {rows.map((row) => (
              <ParcelRow key={row.id} row={row} />
            ))}
          </section>
        );
      })}
    </>
  );
}

function ParcelRow({ row }: { row: ShipmentView }) {
  const [first] = row.orders;
  const next = NEXT[row.status];
  return (
    <Link
      href={`/partner/shipment?id=${row.id}`}
      className="flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-card p-3 text-foreground no-underline hover:bg-muted"
    >
      {first?.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={first.image} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
      ) : (
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted">
          <Package aria-hidden className="size-5 text-muted-foreground" />
        </span>
      )}
      <span className="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
        <span className="line-clamp-2 text-sm font-extrabold break-words text-foreground">
          {first?.title}
          {row.orders.length > 1 ? ` + ${row.orders.length - 1}` : ""}
        </span>
        <span className="block break-words">
          De {row.from} · pour {row.recipient?.name}
        </span>
        <span className={cn("block font-bold", next ? "text-primary" : "text-foreground")}>
          {next ?? row.delivery.courier?.stageLabel ?? SHIPMENT_STATUS_LABEL[row.status]}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
