"use client";

import { useCallback } from "react";
import { MapContainer, type MapContainerProps } from "react-leaflet";
import type { Map as LeafletMap } from "leaflet";

/**
 * `MapContainer` compatible avec la conservation des pages de Next 16.
 *
 * Avec `cacheComponents`, une page quittée reste montée dans une
 * `<Activity mode="hidden">` : son DOM est gardé (masqué), ses effets sont
 * nettoyés, puis rejoués au retour. Le `MapContainer` de react-leaflet détruit
 * la carte Leaflet dans ce nettoyage (`map.remove()`) mais garde l'instance
 * détruite et ne la recrée jamais. Au retour :
 * - tuiles, marqueurs et tracés se rattachent à une carte sans panneaux
 *   → `this.getPane() is undefined` (appendChild) ;
 * - le nettoyage suivant rappelle `remove()` : Leaflet re-tamponne le
 *   conteneur avant de comparer les identifiants
 *   → « Map container is being reused by another instance ».
 *
 * Ici `remove()` ne détruit la carte que si son conteneur a quitté le document
 * (vrai démontage). Masquée, la carte est gardée telle quelle (position et
 * zoom conservés), sans couches : les composants enfants les retirent dans
 * leur propre nettoyage et les remettent au retour, où la taille est
 * recalculée. Si la page masquée est jetée sans être réaffichée, un filet
 * détruit la carte. La destruction n'a lieu qu'une seule fois.
 */

type Guard = { reveal: () => void };

const guards = new WeakMap<LeafletMap, Guard>();
/** Intervalle du filet pour une carte masquée dont la page a été jetée. */
const DETACHED_CHECK_MS = 5_000;

function guardMap(map: LeafletMap): Guard {
  const known = guards.get(map);
  if (known) return known;

  const container = map.getContainer();
  const destroy = map.remove.bind(map);
  let destroyed = false;
  let watch: ReturnType<typeof setInterval> | null = null;

  const stopWatch = () => {
    if (watch != null) clearInterval(watch);
    watch = null;
  };
  const destroyOnce = () => {
    if (destroyed) return;
    destroyed = true;
    stopWatch();
    destroy();
  };

  map.remove = () => {
    if (destroyed) return map;
    if (!container.isConnected) {
      destroyOnce();
      return map;
    }
    // Page masquée (Activity) ou effets rejoués en dev : la carte reste.
    if (watch == null) {
      watch = setInterval(() => {
        if (!container.isConnected) destroyOnce();
      }, DETACHED_CHECK_MS);
    }
    return map;
  };

  const guard: Guard = {
    reveal() {
      if (destroyed) return;
      stopWatch();
      // Le conteneur était en display:none : on remesure (centre conservé).
      map.invalidateSize();
    },
  };
  guards.set(map, guard);
  return guard;
}

export type SafeMapContainerProps = Omit<MapContainerProps, "ref">;

export function SafeMapContainer(props: SafeMapContainerProps) {
  // Rattaché par react-leaflet à la création de la carte et à chaque retour
  // de la page (phase layout), donc avant que les couches ne se réinstallent.
  const attach = useCallback((map: LeafletMap | null) => {
    if (map) guardMap(map).reveal();
  }, []);
  return <MapContainer {...props} ref={attach} />;
}
