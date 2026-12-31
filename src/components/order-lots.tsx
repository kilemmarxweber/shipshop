import { expiryLabel } from "@/lib/lots/lots";
import { cn } from "@/lib/utils";

export type OrderLotLine = { lotNumber: string; expiresOn: string | null; quantity: number };

/**
 * Lots des unités vendues (numéro, péremption), figés sur la commande :
 * traçabilité pour le client et la boutique. Aucun lot : rien n'est rendu.
 */
export function OrderLots({ lots, className }: { lots?: OrderLotLine[] | null; className?: string }) {
  if (!lots?.length) return null;
  const several = lots.length > 1;
  return (
    <p className={cn("text-xs break-words text-muted-foreground", className)}>
      {lots
        .map((lot) => {
          const expiry = expiryLabel(lot.expiresOn);
          return [`Lot ${lot.lotNumber}`, expiry ? `pér. ${expiry}` : null, several ? `× ${lot.quantity}` : null]
            .filter(Boolean)
            .join(" · ");
        })
        .join(" ; ")}
    </p>
  );
}
