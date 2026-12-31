import { orderOptions } from "@/lib/options/options";
import { cn } from "@/lib/utils";

/**
 * Options choisies (accompagnements, suppléments) et instructions du client,
 * figées sur la commande. Rien à afficher : rien n'est rendu.
 */
export function OrderOptions({
  selectedOptions,
  buyerNote,
  className,
}: {
  selectedOptions?: unknown;
  buyerNote?: string | null;
  className?: string;
}) {
  const names = orderOptions(selectedOptions).map((option) => option.name);
  if (!names.length && !buyerNote) return null;
  return (
    <div className={cn("space-y-0.5", className)}>
      {names.length ? <p className="text-xs break-words font-semibold text-foreground">{names.join(", ")}</p> : null}
      {buyerNote ? (
        <p className="text-xs break-words text-amber-700 dark:text-amber-400">Instructions : « {buyerNote} »</p>
      ) : null}
    </div>
  );
}
