import { cn } from "@/lib/utils";

/** Bloc gris avec reflet balayant (port de `SkeletonShimmer` mobile). */
export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return <div aria-hidden className={cn("ss-skeleton rounded-xl", className)} style={style} />;
}

/** Grille de cartes produit en chargement. */
export function ProductGridSkeleton({
  count = 6,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label="Chargement"
      className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", className)}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="aspect-[3/4] w-full rounded-2xl" />
          <Skeleton className="h-3 w-4/5 rounded-full" />
          <Skeleton className="h-3 w-2/5 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** Liste (conversations, commandes…) en chargement. */
export function ListSkeleton({
  rows = 6,
  avatar = true,
  className,
}: {
  rows?: number;
  avatar?: boolean;
  className?: string;
}) {
  return (
    <div role="status" aria-label="Chargement" className={cn("space-y-3", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          {avatar && <Skeleton className="size-11 shrink-0 rounded-full" />}
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-1/2 rounded-full" />
            <Skeleton className="h-3 w-4/5 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
