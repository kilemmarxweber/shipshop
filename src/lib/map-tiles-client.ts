"use client";

import { useEffect, useState } from "react";

export type ClientMapTiles = {
  provider: string;
  url: string;
  attribution: string;
  maxZoom: number;
};

const OSM: ClientMapTiles = {
  provider: "osm",
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap contributors",
  maxZoom: 19,
};

let pending: Promise<ClientMapTiles> | null = null;

function loadTiles() {
  pending ??= fetch("/api/map/config")
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { tiles?: ClientMapTiles } | null) =>
      data?.tiles?.url ? data.tiles : OSM,
    )
    .catch(() => OSM);
  return pending;
}

/**
 * Fond de carte configuré côté serveur (clé CARTO ou autre fournisseur).
 * `null` tant que la config n'est pas chargée : ne rien afficher plutôt que
 * de charger des tuiles qu'on remplacera aussitôt.
 */
export function useMapTiles() {
  const [tiles, setTiles] = useState<ClientMapTiles | null>(null);
  useEffect(() => {
    let alive = true;
    void loadTiles().then((value) => {
      if (alive) setTiles(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return tiles;
}
