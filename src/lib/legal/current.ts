import { LEGAL_DOCS, type LegalSlug } from "@/lib/legal/content";
import { hasRates, withRates } from "@/lib/legal/rates";
import { getPlatformFeeSettings } from "@/lib/platform-fees";

/** Document public avec les taux et frais des réglages admin du moment. */
export async function currentLegalDoc(slug: LegalSlug) {
  const doc = LEGAL_DOCS[slug];
  return hasRates(slug) ? withRates(doc, await getPlatformFeeSettings()) : doc;
}
