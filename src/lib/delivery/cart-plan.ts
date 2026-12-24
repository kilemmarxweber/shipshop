/**
 * Livraison d'un panier : missions dans la ville du client, et collectes avant
 * un envoi vers une autre ville. Le même calcul sert à l'affichage avant
 * paiement et au paiement.
 */
import { planMissions } from "@/lib/delivery/mission-plan";
import { estimateWeight } from "@/lib/product-measures";
import { ShippingUnavailableError, type ShippingQuoteInput } from "@/lib/shipping";
import { planCollects, type CollectCandidate } from "@/lib/shipments/collect-run";
import { chooseMode, planDelivery } from "@/lib/shipments/plan";
import type { TransportMode } from "@/lib/transport/rules";

export type CartLine = { quantity: number; product: { shopId: string; weightGrams: number | null } };

export async function planCart(input: {
  items: CartLine[];
  to: Omit<ShippingQuoteInput, "shopId">;
  transportMode?: TransportMode | null;
  transportOnQuote?: boolean;
  /** Paiement : toute boutique non desservie, ou un moyen non choisi, l'arrête. */
  strict: boolean;
  /** Le client sait payer une collecte entre boutiques. */
  groupTransport: boolean;
}) {
  const shops = new Map<string, { quantity: number; weightGrams: number | null }[]>();
  for (const { quantity, product } of input.items) {
    const lines = shops.get(product.shopId) ?? [];
    lines.push({ quantity: Math.max(1, quantity), weightGrams: product.weightGrams });
    shops.set(product.shopId, lines);
  }
  const weights: Record<string, number> = {};
  const unavailable: { shopId: string; error: string }[] = [];
  const candidates: CollectCandidate[] = [];
  for (const [shopId, lines] of shops) {
    const estimate = estimateWeight(lines);
    weights[shopId] = estimate.grams;
    try {
      const { trip } = await planDelivery(
        { ...input.to, shopId },
        estimate.grams ? [{ weightGrams: estimate.grams }] : null,
        input.transportOnQuote,
      );
      if (!trip) continue;
      const mode = input.strict
        ? chooseMode(trip, input.transportMode)
        : (trip.options.find((option) => option.mode === input.transportMode)?.mode ?? trip.options[0]!.mode);
      candidates.push({ shopId, trip, mode, weightGrams: estimate.missing ? 0 : estimate.grams });
    } catch (error) {
      if (input.strict || !(error instanceof ShippingUnavailableError)) throw error;
      unavailable.push({ shopId, error: error.message });
    }
  }
  const [missions, collects] = await Promise.all([
    planMissions({ ...input.to, shopIds: [...shops.keys()], weights }),
    input.groupTransport ? planCollects(candidates) : [],
  ]);
  return { missions, collects, unavailable };
}
