/**
 * Taux et frais des textes publics (CGU, aide, lexique, politique vendeur).
 *
 * Le texte de content.ts est écrit avec les taux d'origine. À la lecture, chaque
 * passage ci-dessous est réécrit avec les taux du moment (réglages admin) : un
 * taux changé se voit aussitôt sur le site et dans l'app, sans recoder ni
 * publier de nouvelle version. La version du document ne bouge pas : personne
 * n'a à accepter de nouveau les CGU.
 *
 * Si une phrase de content.ts est reformulée, rates.test.ts échoue et nomme le
 * passage à corriger ici.
 */
import type { LegalDoc, LegalSlug } from "@/lib/legal/content";
import {
  DEFAULT_FEE_SETTINGS,
  SALE_FEE_VOLUME_TIERS,
  saleFeeBpsForMonthlyGmvUsd,
  type PlatformFeeSettingsRow,
} from "@/lib/platform-fee-math";

type Rates = Record<"depot" | "retrait" | "externe" | "interne" | "livraison" | "vente" | "vente2" | "vente3" | "vente4", string>;

/** 450 → « 4,5 % », avec l'espace insécable des textes. */
const pct = (bps: number) => `${String(bps / 100).replace(".", ",")}\u00a0%`;

function ratesOf(settings: PlatformFeeSettingsRow): Rates {
  const [vente, vente2, vente3, vente4] = SALE_FEE_VOLUME_TIERS.map((tier) =>
    pct(saleFeeBpsForMonthlyGmvUsd(tier.maxGmvUsdCents, settings.saleFeeBpsDefault)),
  );
  return {
    depot: pct(settings.depositFeeBps),
    retrait: pct(settings.withdrawFeeBps),
    externe: pct(settings.transferExternalFeeBps),
    interne: settings.transferInternalFeeBps > 0 ? pct(settings.transferInternalFeeBps) : "Gratuit",
    livraison: pct(settings.shippingFeeBps),
    vente,
    vente2,
    vente3,
    vente4,
  };
}

/** Passages qui citent un taux réglable. « ~ » : espace insécable. */
export const RATE_PASSAGES: Partial<Record<LegalSlug, string[]>> = {
  aide: ["(frais {depot})", "avec {retrait} de frais", "(commission de {vente} au plus)"],
  lexique: ["{vente} de base, jusqu’à {vente4} pour"],
  cgu: [
    "Le taux de base est de {vente}~;",
    "500~$ | {vente}",
    "2~500~$ | {vente2}",
    "10~000~$ | {vente3}",
    "Plus de 10~000~$ | {vente4}",
    "| Dépôt par Mobile Money | {depot} (",
    "| Retrait des Recharges ou des gains de livraison | {retrait}",
    "| Envoi vers un autre compte Kwetu Shop | {interne}",
    "| Envoi hors Kwetu Shop | {externe}",
    "Kwetu Shop retient {livraison} des frais de livraison",
  ],
  vendeur: ["Commission~: {vente} de base, puis {vente2}, {vente3} ou {vente4} selon"],
};

const fill = (passage: string, rates: Rates) =>
  passage.replaceAll("~", "\u00a0").replace(/\{(\w+)\}/g, (_, key: keyof Rates) => rates[key]);

const ORIGINAL = ratesOf(DEFAULT_FEE_SETTINGS);

/** Le document avec les taux du moment ; le même objet si rien n'a changé. */
export function withRates(doc: LegalDoc, settings: PlatformFeeSettingsRow): LegalDoc {
  const passages = RATE_PASSAGES[doc.slug];
  if (!passages) return doc;
  const rates = ratesOf(settings);
  const changes = passages
    .map((passage) => [fill(passage, ORIGINAL), fill(passage, rates)] as const)
    .filter(([from, to]) => from !== to);
  if (!changes.length) return doc;
  // Une seule passe : un taux déjà écrit n'est pas relu comme un taux d'origine.
  const rewrite = (line: string) => {
    const hit = changes.find(([from]) => line.includes(from));
    return hit ? line.replace(hit[0], () => hit[1]) : line;
  };
  const changedAt = settings.updatedAt.toISOString().slice(0, 10);
  return {
    ...doc,
    updatedAt: changedAt > doc.updatedAt ? changedAt : doc.updatedAt,
    sections: doc.sections.map((section) => ({ ...section, body: section.body.map(rewrite) })),
  };
}

export const hasRates = (slug: LegalSlug) => Boolean(RATE_PASSAGES[slug]);
