/** Rapport de la demande : ce que l'écran montre, en tableaux. */
import { loadDemandReport } from "@/lib/demand-report/load";
import type { ReportDoc } from "./doc";
import type { ExportRange } from "./range";

const OUTCOME: Record<string, string> = {
  reached: "Objectif atteint",
  running: "En cours",
  missed: "Non atteint",
  suspended: "Suspendu",
};

const STATE: Record<string, string> = { upcoming: "À venir", running: "En cours", ended: "Terminé" };

export async function buildDemandExport(input: { range: ExportRange; tz: number }): Promise<ReportDoc> {
  const { range, tz } = input;
  const report = await loadDemandReport(range);
  const { summary } = report;
  const date = (iso: string | null) => (iso ? new Date(iso) : null);

  return {
    fileName: `demandes-${range.label}`,
    title: "Rapport de la demande",
    period: range.label,
    tz,
    generatedAt: new Date(),
    summary: [
      { label: "J’aime", value: summary.likes, kind: "int" },
      { label: "Commandes au prix normal", value: summary.normalOrders, kind: "int" },
      { label: "Unités au prix normal", value: summary.normalUnits, kind: "int" },
      { label: "ShipDeals payés", value: summary.deals, kind: "int" },
      { label: "Unités en ShipDeal", value: summary.dealUnits, kind: "int" },
      { label: "Part des unités en ShipDeal (%)", value: summary.dealSharePct, kind: "int" },
    ],
    sections: [
      {
        title: "Produits",
        columns: [
          { label: "Article", width: 32 },
          { label: "Boutique" },
          { label: "Catégorie", width: 16 },
          { label: "J’aime", kind: "int", width: 9 },
          { label: "Commandés", kind: "int", width: 12 },
          { label: "Achetés", kind: "int", width: 10 },
          { label: "Unités prix normal", kind: "int" },
          { label: "Montant prix normal", kind: "money" },
          { label: "Unités ShipDeal", kind: "int" },
          { label: "Montant ShipDeal", kind: "money" },
          { label: "Devise", width: 8 },
        ],
        rows: report.products.map((p) => [
          p.title,
          p.shopName,
          p.category,
          p.likes,
          p.ordered,
          p.bought,
          p.normal.units,
          p.normal.cents,
          p.deal.units,
          p.deal.cents,
          p.currency,
        ]),
      },
      {
        title: "Catégories",
        columns: [
          { label: "Catégorie", width: 24 },
          { label: "J’aime", kind: "int" },
          { label: "Unités commandées", kind: "int" },
          { label: "Dont ShipDeal", kind: "int" },
        ],
        rows: report.categories.map((c) => [c.category, c.likes, c.ordered, c.dealUnits]),
      },
      {
        title: "Boosts",
        columns: [
          { label: "Article", width: 30 },
          { label: "Boutique" },
          { label: "Résultat", width: 18 },
          { label: "Objectif (vues)", kind: "int" },
          { label: "Vues", kind: "int" },
          { label: "Atteint (%)", kind: "int" },
          { label: "Clics", kind: "int" },
          { label: "Commandes", kind: "int" },
          { label: "Ventes", kind: "money" },
          { label: "Devise", width: 8 },
          { label: "Début", kind: "date" },
          { label: "Fin", kind: "date" },
        ],
        rows: report.objectives.boosts.rows.map((b) => [
          b.productTitle,
          b.shopName,
          OUTCOME[b.outcome] ?? b.outcome,
          b.goalImpressions,
          b.impressions,
          b.progressPct,
          b.clicks,
          b.orders,
          b.revenueCents,
          b.currency,
          date(b.startsAt),
          date(b.endsAt),
        ]),
      },
      {
        title: "Campagnes",
        columns: [
          { label: "Campagne", width: 30 },
          { label: "État", width: 12 },
          { label: "Vues", kind: "int" },
          { label: "Clics", kind: "int" },
          { label: "Conversions", kind: "int" },
          { label: "Budget", kind: "money" },
          { label: "Devise", width: 8 },
          { label: "Début", kind: "date" },
          { label: "Fin", kind: "date" },
        ],
        rows: report.objectives.campaigns.rows.map((c) => [
          c.title,
          STATE[c.state] ?? c.state,
          c.impressions,
          c.clicks,
          c.conversions,
          c.budgetCents,
          c.currency,
          date(c.startsAt),
          date(c.endsAt),
        ]),
      },
      {
        title: "Défis",
        columns: [
          { label: "Défi", width: 30 },
          { label: "État", width: 12 },
          { label: "Ville" },
          { label: "Inscrits (période)", kind: "int" },
          { label: "Inscrits (total)", kind: "int" },
          { label: "Début", kind: "date" },
          { label: "Fin", kind: "date" },
        ],
        rows: report.objectives.challenges.rows.map((c) => [
          c.title,
          STATE[c.state] ?? c.state,
          c.city ?? "",
          c.participants,
          c.totalParticipants,
          date(c.startsAt),
          date(c.endsAt),
        ]),
      },
    ],
    notes: ["Les montants restent dans leur devise : on n’additionne pas des dollars et des francs."],
  };
}
