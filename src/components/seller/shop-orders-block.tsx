import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/** « Commandes boutique », plusieurs boutiques : un bloc par boutique. */
export function ShopOrdersBlock({
  name,
  ownerName,
  logoUrl,
  open,
  total,
  onSeeAll,
  children,
}: {
  name: string;
  /** Vue ShipShop : à qui est la boutique. */
  ownerName?: string | null;
  logoUrl?: string | null;
  /** Commandes pas encore terminées. */
  open: number;
  total: number;
  /** Absent quand tout est déjà affiché. */
  onSeeAll?: () => void;
  children?: ReactNode;
}) {
  const count = total === 0 ? "Aucune commande" : `${total} commande${total > 1 ? "s" : ""}`;
  return (
    <section
      aria-label={name}
      className={cn(
        "flex flex-col gap-2.5 rounded-[20px] border bg-[rgba(127,127,140,0.08)] p-2.5",
        open > 0 ? "border-primary/40" : "border-[rgba(127,127,140,0.22)]",
      )}
    >
      <div className="flex items-center gap-2.5 px-1">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt="" className="size-[38px] shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid size-[38px] shrink-0 place-items-center rounded-full bg-primary font-extrabold text-primary-foreground">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-extrabold">{name}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {[ownerName, count].filter(Boolean).join(" · ")}
          </p>
        </div>
        {open > 0 ? (
          <span className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-[11px] font-extrabold text-primary-foreground">
            {open} en cours
          </span>
        ) : null}
      </div>
      {children}
      {onSeeAll ? (
        <button
          type="button"
          onClick={onSeeAll}
          aria-label={`Voir les ${total} commandes de ${name}`}
          className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[13px] font-bold hover:bg-muted"
        >
          {total === 1 ? "Voir la commande" : `Voir les ${total} commandes`}
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      ) : null}
    </section>
  );
}
