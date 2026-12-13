"use client";

import { TileLayer } from "react-leaflet";
import { useMapTiles } from "@/lib/map-tiles-client";

/** Fond de carte configuré côté serveur (voir /api/map/config). */
export function MapTileLayer() {
  const tiles = useMapTiles();
  if (!tiles) return null;
  return (
    <TileLayer
      key={tiles.url}
      url={tiles.url}
      attribution={tiles.attribution}
      maxZoom={tiles.maxZoom}
    />
  );
}
