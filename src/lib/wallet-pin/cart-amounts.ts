import type { PinAmount } from "@/lib/wallet-pin/prompt";

/**
 * Montants du panier par devise, tels que le serveur les débitera. `fees` :
 * transport boutique par boutique ; sans lui, le total va à chaque devise.
 */
export function cartAmounts(
  lines: { currency?: string | null; priceCents: number; quantity?: number | null }[],
  shippingCents: number,
  fees?: { currency: string; feeCents: number }[],
): PinAmount[] {
  const totals = new Map<string, number>();
  const add = (currency: string, cents: number) => totals.set(currency, (totals.get(currency) ?? 0) + cents);
  for (const line of lines) add(line.currency ?? "USD", line.priceCents * Math.max(1, line.quantity ?? 1));
  if (shippingCents > 0) {
    const codes = [...totals.keys()];
    if (codes.length > 1 && fees?.length) for (const fee of fees) add(fee.currency, fee.feeCents);
    else for (const code of codes) add(code, shippingCents);
  }
  return [...totals].map(([currency, cents]) => ({ currency, cents }));
}
