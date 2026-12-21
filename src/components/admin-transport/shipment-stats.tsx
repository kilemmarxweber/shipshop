"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageLoader } from "@/components/page-loader";
import { fetchJson } from "@/lib/fetch-json";
import type { Count, ShipmentStats } from "@/lib/shipments/stats";
import { cn, formatMoney } from "@/lib/utils";

const PERIODS = [
  { days: 7, label: "7 jours" },
  { days: 30, label: "30 jours" },
  { days: 90, label: "90 jours" },
  { days: 365, label: "1 an" },
] as const;

const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const percent = (rate: number | null) => (rate == null ? "—" : `${Math.round(rate * 100)} %`);
const dayText = (value: number | null) => (value == null ? "—" : `${number.format(value)} j`);
const when = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Statistiques des expéditions entre villes et pays, sur une période. */
export function ShipmentStatsPanel() {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<{ days: number; stats: ShipmentStats | null; error: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchJson<ShipmentStats & { error?: string }>(`/api/admin/shipments/stats?days=${days}`).then(({ res, data: body }) => {
      if (!alive) return;
      setData(
        res.ok && body
          ? { days, stats: body, error: null }
          : { days, stats: null, error: body?.error ?? "Statistiques indisponibles pour le moment" },
      );
    });
    return () => {
      alive = false;
    };
  }, [days]);

  const stats = data?.days === days ? data.stats : null;

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Période" className="flex rounded-xl border border-border p-1">
          {PERIODS.map((period) => (
            <button
              key={period.days}
              type="button"
              role="radio"
              aria-checked={days === period.days}
              onClick={() => setDays(period.days)}
              className={cn(
                "min-h-9 rounded-lg px-3 text-xs font-semibold",
                days === period.days ? "bg-foreground/10" : "text-muted-foreground",
              )}
            >
              {period.label}
            </button>
          ))}
        </div>
        <Link href="/shops/shipments" className="min-h-9 content-center text-xs font-semibold text-primary">
          Voir toutes les expéditions
        </Link>
      </div>

      {data?.days === days && data.error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 px-3 py-3 text-sm">
          {data.error}
        </p>
      ) : !stats ? (
        <PageLoader />
      ) : (
        <StatsBody stats={stats} />
      )}
    </div>
  );
}

function StatsBody({ stats }: { stats: ShipmentStats }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Envois créés ces {stats.days} derniers jours. Les montants sont ceux payés et non rendus, dans la devise du tarif.
      </p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Colis envoyés" value={number.format(stats.shipments)} note={`${stats.inTransit} en route`} />
        <Tile label="Poids transporté" value={`${number.format(stats.kilograms)} kg`} note="Poids confirmés et payés" />
        <Tile
          label="Livraison réussie"
          value={percent(stats.success.rate)}
          note={`${stats.success.received} sur ${stats.success.closed} envois partis et terminés`}
        />
        <Tile
          label="Envois avec incident"
          value={percent(stats.incidents.rate)}
          note={`${stats.incidents.shipments} sur ${stats.incidents.shipped} partis`}
        />
      </div>

      <Section title="Chiffre d’affaires cargo">
        {stats.money.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {stats.money.map((sums) => (
              <div key={sums.currency} className="rounded-xl border border-border p-3">
                <p className="text-xs text-muted-foreground">Encaissé en {sums.currency}</p>
                <p className="text-2xl font-semibold">
                  {formatMoney(sums.transport + sums.customs + sums.fees + sums.finalDelivery, sums.currency)}
                </p>
                <dl className="mt-2 space-y-1 text-sm">
                  <Line label="Transport" value={formatMoney(sums.transport, sums.currency)} />
                  <Line label="Douane et formalités" value={formatMoney(sums.customs, sums.currency)} />
                  <Line label="Autres frais" value={formatMoney(sums.fees, sums.currency)} />
                  <Line label="Livraison finale" value={formatMoney(sums.finalDelivery, sums.currency)} />
                </dl>
              </div>
            ))}
          </div>
        ) : (
          <Empty>Aucun transport payé sur la période.</Empty>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Ranked title="Colis par pays" rows={stats.byCountry} />
        <Ranked title="Colis par province" rows={stats.byProvince} />
        <Ranked title="Colis par ville d’arrivée" rows={stats.byCity} />
      </div>

      <Section title="Délais par route">
        {stats.routes.length ? (
          <Table
            head={["Route", "Envois", "Transport (moyenne)", "Commande → réception"]}
            rows={stats.routes.map((route) => [
              `${route.from} → ${route.to}`,
              String(route.shipments),
              dayText(route.transitDays),
              dayText(route.totalDays),
            ])}
          />
        ) : (
          <Empty>Aucun envoi sur la période.</Empty>
        )}
      </Section>

      <Section title="Partenaires de destination">
        {stats.partners.length ? (
          <Table
            head={["Partenaire", "Attendus", "Reçus", "Remis", "Échecs de livraison", "Délai chez lui"]}
            rows={stats.partners.map((partner) => [
              partner.name,
              String(partner.expected),
              String(partner.received),
              String(partner.delivered),
              String(partner.failures),
              dayText(partner.holdDays),
            ])}
          />
        ) : (
          <Empty>Aucun colis confié à un partenaire sur la période.</Empty>
        )}
      </Section>

      <Section
        title="Trajets demandés sans route"
        hint="Des clients ont cherché un prix pour ces trajets : ouvrez la route dans l’onglet Transport pour les servir."
      >
        {stats.uncovered.length ? (
          <Table
            head={["Trajet", "Recherches", "Dernière"]}
            rows={stats.uncovered.map((row) => [`${row.from} → ${row.to}`, String(row.requests), when(row.lastAt)])}
          />
        ) : (
          <Empty>Aucun trajet demandé sans route.</Empty>
        )}
      </Section>

      <Section title="Incidents récents">
        {stats.recentIncidents.length ? (
          <ul className="space-y-2">
            {stats.recentIncidents.map((incident, index) => (
              <li key={`${incident.shipmentId}-${index}`} className="min-w-0 rounded-xl border border-border p-3 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold">{incident.label}</span>
                  <span className="text-xs text-muted-foreground">{when(incident.at)}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {incident.route}
                  {incident.by ? ` · par ${incident.by}` : ""}
                </p>
                {incident.note ? <p className="mt-1 break-words">« {incident.note} »</p> : null}
                <Link
                  href={`/shops/shipments?id=${incident.shipmentId}`}
                  className="mt-1 inline-flex min-h-9 items-center text-xs font-semibold text-primary"
                >
                  Ouvrir l’expédition
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Aucun incident sur la période.</Empty>
        )}
      </Section>
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{value}</p>
      <p className="text-xs break-words text-muted-foreground">{note}</p>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-3">
      <div>
        <h2 className="text-base font-bold">{title}</h2>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-border px-3 py-4 text-sm text-muted-foreground">{children}</p>;
}

const SHOWN = 8;

/** Liste classée : un nom, une barre et le nombre par ligne, barres alignées. */
function Ranked({ title, rows }: { title: string; rows: Count[] }) {
  const top = rows.slice(0, SHOWN);
  const rest = rows.slice(SHOWN).reduce((sum, row) => sum + row.count, 0);
  const max = Math.max(1, ...top.map((row) => row.count));
  return (
    <Section title={title}>
      {top.length ? (
        <ul className="space-y-2.5">
          {top.map((row) => (
            <li key={row.name} className="min-w-0 space-y-1">
              <p className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{row.name}</span>
                <span className="shrink-0 tabular-nums">{row.count}</span>
              </p>
              <div className="h-2 rounded-full bg-primary/15" aria-hidden>
                <div className="h-2 rounded-full bg-primary" style={{ width: `${(row.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
          {rest > 0 ? (
            <li className="text-xs text-muted-foreground">
              Et {rest} colis vers {rows.length - SHOWN} autre{rows.length - SHOWN > 1 ? "s" : ""}
            </li>
          ) : null}
        </ul>
      ) : (
        <Empty>Aucun colis.</Empty>
      )}
    </Section>
  );
}

/** Tableau simple ; il défile seul sur un petit écran, sans élargir la page. */
function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            {head.map((cell, index) => (
              <th key={cell} scope="col" className={cn("px-3 py-2 font-semibold", index > 0 && "text-right")}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-border last:border-0">
              {row.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row" className="px-3 py-2 text-left font-medium break-words">
                    {cell}
                  </th>
                ) : (
                  <td key={index} className="px-3 py-2 text-right tabular-nums">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
