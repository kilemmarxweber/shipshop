"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import type { BoostReportData } from "@/lib/boost/report";
import { PageLoader } from "@/components/page-loader";

/**
 * Rapport de campagne ShipBoost (web) : même contenu que dans l'app,
 * imprimable / « Enregistrer en PDF » depuis le navigateur.
 */
export default function BoostReportPage() {
  const { id } = useParams<{ id: string }>();
  const { data: session, isPending } = authClient.useSession();
  const [report, setReport] = useState<BoostReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || !id) return;
    void fetchJson<{ report?: BoostReportData; error?: string }>(
      `/api/boost/campaigns/${encodeURIComponent(id)}`,
    ).then(({ res, data }) => {
      if (!res.ok) setError(data?.error ?? "Rapport indisponible");
      else setReport(data?.report ?? null);
    });
  }, [session, id]);

  if (isPending) return <PageLoader />;
  if (!session) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted-foreground">
        <Link href="/auth/login" className="text-primary">Connecte-toi</Link> pour voir ce rapport.
      </p>
    );
  }
  if (error) return <p className="px-4 py-12 text-center text-sm text-muted-foreground">{error}</p>;
  if (!report) return <PageLoader />;

  const r = report;
  const cur = r.identification.currency;
  const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)} %`;
  const n = (v: number) => Math.round(v).toLocaleString("fr-FR");
  const sheetTime = (v: number | null | undefined) =>
    v == null ? "—" : v < 60 ? `${v} s` : `${Math.floor(v / 60)} min ${v % 60} s`;
  const cost = (v: number | null) => (v == null ? "—" : formatMoney(v, cur));
  const date = (iso: string) => new Date(iso).toLocaleDateString("fr-FR");
  const sections: [string, [string, string][]][] = [
    [
      "Campagne",
      [
        ["Article", r.identification.productTitle],
        ["Boutique", r.identification.shopName],
        ["Zone ciblée", `${r.identification.zone}${r.identification.geoStrict ? " (stricte)" : ""}`],
        ["Période", `${date(r.identification.startsAt)} → ${date(r.identification.endedAt ?? r.identification.endsAt)}`],
        ["Budget consommé", `${formatMoney(r.identification.budgetConsumedCents, cur)} / ${formatMoney(r.identification.budgetCents, cur)}`],
        ["Objectif initial", `${n(r.identification.goalImpressions)} impressions`],
      ],
    ],
    [
      "Diffusion",
      [
        ["Impressions visibles", n(r.delivery.impressions)],
        ["Clients touchés", n(r.delivery.reach)],
        ["Fréquence moyenne", String(r.delivery.avgFrequency)],
        ["Apparitions dans le fil", n(r.delivery.opportunities)],
        ["Vues de la fiche", n(r.delivery.productViews)],
        ["Temps moyen sur la fiche", sheetTime(r.delivery.avgSheetSeconds)],
        ...r.delivery.zones.slice(0, 10).map((z): [string, string] => [`Zone · ${z.label}`, n(z.impressions)]),
      ],
    ],
    [
      "Engagement",
      [
        ["Clics", `${n(r.engagement.clicks)} (${pct(r.engagement.ctr)})`],
        ["J'aime", n(r.engagement.likes)],
        ["Favoris", r.engagement.favorites == null ? "—" : n(r.engagement.favorites)],
        ["Partages", n(r.engagement.shares)],
        ["Commentaires", n(r.engagement.comments)],
        ["Visites de la boutique", n(r.engagement.shopVisits)],
      ],
    ],
    [
      "Ventes",
      [
        ["Ajouts au panier", n(r.commerce.addToCarts)],
        ["Commandes payées", n(r.commerce.orders)],
        ["Achats confirmés", n(r.commerce.confirmedPurchases)],
        ["Annulées / remboursées", n(r.commerce.cancelledOrders)],
        ["Ventes attribuées", formatMoney(r.commerce.attributedRevenueCents, cur)],
        ["dont confirmées", formatMoney(r.commerce.confirmedRevenueCents, cur)],
        ["Taux de conversion", pct(r.commerce.conversionRate, 2)],
        ["Après clic / après vue", `${r.commerce.afterClick} / ${r.commerce.afterView}`],
      ],
    ],
    [
      "Analyse",
      [
        ["Objectif", `${r.analysis.goalReached ? "atteint" : "non atteint"} · ${r.analysis.completionPct} %`],
        ["Coût par impression", cost(r.analysis.costPerImpressionCents)],
        ["Coût par client touché", cost(r.analysis.costPerReachCents)],
        ["Coût par clic", cost(r.analysis.costPerClickCents)],
        ["Coût par achat", cost(r.analysis.costPerPurchaseCents)],
      ],
    ],
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-5 print:max-w-none print:px-0">
      <div className="flex items-center justify-between print:hidden">
        <Link href="/shops" className="inline-flex items-center gap-1 text-xs text-primary">
          <ArrowLeft className="size-3" /> Boutiques
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground"
        >
          <Printer className="size-3.5" /> Imprimer / PDF
        </button>
      </div>
      <div>
        <h1 className="font-heading text-xl font-bold">Rapport ShipBoost</h1>
        <p className="text-sm text-muted-foreground">
          {r.provisional ? "Provisoire : campagne en cours." : "Rapport final."}
        </p>
        <p className="mt-2 text-base font-bold">
          {n(r.delivery.impressions)} / {n(r.identification.goalImpressions)} impressions visibles ({r.analysis.completionPct} %)
        </p>
        <div className="mt-1 h-2 overflow-hidden rounded bg-muted">
          <div className="h-2 bg-trust" style={{ width: `${Math.min(100, r.analysis.completionPct)}%` }} />
        </div>
      </div>
      {sections.map(([title, rows]) => (
        <section key={title} className="rounded-2xl border border-border bg-surface p-4 print:break-inside-avoid">
          <p className="mb-2 text-sm font-bold">{title}</p>
          <table className="w-full text-sm">
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label} className="border-t border-border first:border-0">
                  <td className="py-1.5 text-muted-foreground">{label}</td>
                  <td className="py-1.5 text-right font-semibold">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <section className="rounded-2xl border border-border bg-surface p-4">
        <p className="mb-2 text-sm font-bold">Conseils pour la prochaine campagne</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {r.analysis.recommendations.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </section>
      <p className="text-xs text-muted-foreground">
        Impression : carte affichée au moins 1 seconde, à 50 % ou plus. Vente attribuée : commande d’un
        client qui a vu (24 h) ou cliqué (7 jours) le boost. Estimations jamais garanties.
      </p>
    </div>
  );
}
