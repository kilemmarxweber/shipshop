import { fetchJson } from "@/lib/fetch-json";

const pending = new Map<string, ReturnType<typeof fetchJson>>();

/**
 * « Mes Business » en version légère (sans la description complète du type).
 * Plusieurs blocs d'une même page la demandent au chargement : un seul appel.
 * `team` : avec les Business où le compte est équipier.
 */
export function fetchMyShops<T>({ team = false } = {}) {
  const url = `/api/shops?mine=1&light=1${team ? "&team=1" : ""}`;
  let request = pending.get(url);
  if (!request) {
    request = fetchJson(url).finally(() => pending.delete(url));
    pending.set(url, request);
  }
  return request as Promise<{ res: Response; data: T | null }>;
}
