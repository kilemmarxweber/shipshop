"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";

type State<T> = { key: string; data?: T; error?: string };

/**
 * Charge une donnée du serveur pour `key` (null : rien à charger). Une réponse
 * arrivée après un changement de clé est ignorée ; `reload` garde l'affichage
 * en place, `retry` repart de l'état de chargement.
 */
export function useResource<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<State<T> | null>(null);
  const [tick, setTick] = useState(0);
  const run = useEffectEvent(load);

  useEffect(() => {
    if (key === null) return;
    let alive = true;
    run().then(
      (data) => {
        if (alive) setState({ key, data });
      },
      (error: unknown) => {
        if (!alive) return;
        const message = error instanceof Error ? error.message : "Chargement impossible";
        setState((prev) => ({
          key,
          data: prev?.key === key ? prev.data : undefined,
          error: message,
        }));
      },
    );
    return () => {
      alive = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const retry = useCallback(() => {
    setState(null);
    setTick((value) => value + 1);
  }, []);
  const current = state?.key === key ? state : null;
  return {
    data: current?.data,
    error: current?.error ?? null,
    loading: key !== null && !current,
    reload,
    retry,
  };
}
