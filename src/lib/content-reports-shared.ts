/** Ce qu'on peut signaler depuis l'app ou le site. */
export const REPORT_TARGETS = [
  "PRODUCT",
  "SHOP",
  "USER",
  "STORY",
  "LIVE",
  "COMMENT",
  "LIVE_CHAT",
  "MESSAGE",
  "CONVERSATION",
  "WANTED",
  "EVENT",
] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

/** Motifs, du plus grave au plus général (repris par l'app mobile). */
export const REPORT_REASONS = [
  { code: "MINOR_SAFETY", label: "Mise en danger d'un mineur" },
  { code: "SEXUAL", label: "Nudité ou contenu sexuel" },
  { code: "VIOLENCE", label: "Violence, menaces ou incitation" },
  { code: "HATE", label: "Haine, harcèlement ou insultes" },
  { code: "SCAM", label: "Arnaque, fraude ou paiement hors Kuetu Shop" },
  { code: "PROHIBITED", label: "Produit interdit ou dangereux" },
  { code: "COUNTERFEIT", label: "Contrefaçon" },
  { code: "IMPERSONATION", label: "Usurpation d'identité ou faux compte" },
  { code: "IP", label: "Atteinte à mes droits (marque, photo, auteur)" },
  { code: "PRIVACY", label: "Publication de données personnelles" },
  { code: "SPAM", label: "Spam ou publicité trompeuse" },
  { code: "OTHER", label: "Autre problème" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["code"];
export const REPORT_REASON_CODES = REPORT_REASONS.map((r) => r.code) as [
  ReportReason,
  ...ReportReason[],
];

/** Motifs traités en priorité dans la file admin. */
export const URGENT_REASONS: ReadonlySet<string> = new Set([
  "MINOR_SAFETY",
  "SEXUAL",
  "VIOLENCE",
]);

export const REPORT_TARGET_LABEL: Record<ReportTarget, string> = {
  PRODUCT: "Produit",
  SHOP: "Business",
  USER: "Compte",
  STORY: "Story",
  LIVE: "Live",
  COMMENT: "Commentaire",
  LIVE_CHAT: "Message de live",
  MESSAGE: "Message privé",
  CONVERSATION: "Conversation",
  WANTED: "Demande « Je cherche »",
  EVENT: "Événement",
};

export function reasonLabel(code: string) {
  return REPORT_REASONS.find((r) => r.code === code)?.label ?? code;
}
