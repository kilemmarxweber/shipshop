import { PackageX } from "lucide-react";
import Link from "next/link";
import { lossText, lossTitle, type LossSide, type LossView } from "@/lib/loss-view";

/** Colis perdu ou abîmé : ce qui se passe maintenant, pour le client ou la boutique. */
export function LossCard({ loss, side }: { loss: LossView; side: LossSide }) {
  return (
    <section className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
      <h2 className="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-400">
        <PackageX className="size-4 shrink-0" />
        {lossTitle(loss)}
      </h2>
      <p className="mt-1 text-xs leading-relaxed">{lossText(loss, side)}</p>
      {loss.replacementOrderId ? (
        <Link
          href={`/orders/${loss.replacementOrderId}`}
          className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground no-underline"
        >
          Voir la nouvelle commande
        </Link>
      ) : null}
    </section>
  );
}
