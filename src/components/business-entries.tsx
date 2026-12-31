import {
  Croissant,
  HeartPulse,
  ShoppingCart,
  Store,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { MARKET_ENTRIES, type MarketEntryId } from "@/lib/marketplace/directory";
import { cn } from "@/lib/utils";

/** Icône et couleur de chaque entrée de la marketplace (site). */
export const ENTRY_LOOK: Record<MarketEntryId, { icon: LucideIcon; color: string }> = {
  boutiques: { icon: Store, color: "#FF6600" },
  restaurants: { icon: UtensilsCrossed, color: "#E5484D" },
  supermarches: { icon: ShoppingCart, color: "#0E9F6E" },
  pharmacies: { icon: HeartPulse, color: "#059669" },
  boulangeries: { icon: Croissant, color: "#B45309" },
  specialises: { icon: Wrench, color: "#5E5CE6" },
};

/**
 * Entrées de la marketplace (Boutiques, Restaurants…) : chacune ouvre
 * l'annuaire des Business déjà filtré.
 */
export function BusinessEntries({ className }: { className?: string }) {
  return (
    <section className={cn("mb-6", className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-heading text-[1.05rem] font-bold tracking-tight">Les Business</h2>
        <Link href="/businesses" className="text-xs font-bold text-primary no-underline">
          Tout voir
        </Link>
      </div>
      {/* Téléphone : une seule ligne qui défile ; plus large : 6 colonnes. */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-6 sm:overflow-visible sm:px-0">
        {MARKET_ENTRIES.map((entry) => {
          const look = ENTRY_LOOK[entry.id];
          const Icon = look.icon;
          return (
            <Link
              key={entry.id}
              href={`/businesses?entry=${entry.id}`}
              className="flex w-[6.75rem] shrink-0 flex-col items-center gap-1.5 rounded-2xl border border-border bg-surface px-2 py-3 text-center no-underline sm:w-auto sm:min-w-0"
            >
              <span
                className="flex size-10 items-center justify-center rounded-full"
                style={{ backgroundColor: `${look.color}22`, color: look.color }}
              >
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="w-full break-words text-xs font-bold leading-tight text-foreground">{entry.label}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
