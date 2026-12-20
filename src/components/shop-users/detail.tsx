"use client";

import { ErrorState, Loading } from "@/components/shop-users/ui";
import { useResource } from "@/lib/use-resource";
import type { ReactNode } from "react";

/** Charge une fiche : chargement, erreur avec nouvel essai, puis le contenu. */
export function Detail<T>({
  id,
  load,
  children,
}: {
  id: string;
  load: () => Promise<T>;
  children: (data: T, reload: () => void) => ReactNode;
}) {
  const { data, error, reload, retry } = useResource(id, load);
  if (data) return children(data, reload);
  if (error) return <ErrorState message={error} onRetry={retry} />;
  return <Loading />;
}
