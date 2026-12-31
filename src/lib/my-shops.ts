import { fetchJson } from "@/lib/fetch-json";

let pending: ReturnType<typeof fetchJson> | null = null;

/**
 * « Mes Business » en version légère (sans la description complète du type).
 * Plusieurs blocs d'une même page la demandent au chargement : un seul appel.
 */
export function fetchMyShops<T>() {
  pending ??= fetchJson("/api/shops?mine=1&light=1").finally(() => {
    pending = null;
  });
  return pending as Promise<{ res: Response; data: T | null }>;
}
