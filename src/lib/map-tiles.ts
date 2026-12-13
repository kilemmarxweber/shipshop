/**
 * Fond de carte (suivi de livraison, choix d'adresse, carte livreur).
 *
 * - CARTO_BASEMAPS_KEY : clé gratuite CARTO (carto.com/basemaps/apikey).
 *   Sans clé, CARTO renvoie une tuile « API KEY REQUIRED ».
 * - MAP_TILE_URL (+ MAP_TILE_ATTRIBUTION) : autre fournisseur au format
 *   {z}/{x}/{y} (MapTiler, Stadia…), prioritaire sur CARTO.
 * - Sinon : OpenStreetMap (usage modéré uniquement).
 */
export type MapTileConfig = {
  provider: "custom" | "carto" | "osm";
  /** Gabarit {z}/{x}/{y} ; {r} = « @2x » sur écran haute densité (ou vide). */
  url: string;
  /** Attribution texte (obligatoire sur chaque carte). */
  attribution: string;
  maxZoom: number;
};

export const OSM_TILES: MapTileConfig = {
  provider: "osm",
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap contributors",
  maxZoom: 19,
};

export function mapTileConfig(): MapTileConfig {
  const custom = process.env.MAP_TILE_URL?.trim();
  if (custom && /^https:\/\/.+\{z\}.+\{x\}.+\{y\}/.test(custom)) {
    return {
      provider: "custom",
      url: custom,
      attribution:
        process.env.MAP_TILE_ATTRIBUTION?.trim() || "© OpenStreetMap contributors",
      maxZoom: 20,
    };
  }
  const key = process.env.CARTO_BASEMAPS_KEY?.trim();
  if (key) {
    return {
      provider: "carto",
      url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(key)}`,
      attribution: "© OpenStreetMap contributors, © CARTO",
      maxZoom: 20,
    };
  }
  return OSM_TILES;
}
