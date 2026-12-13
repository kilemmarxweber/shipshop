import { NextResponse, connection } from "next/server";
import { OSM_TILES, mapTileConfig } from "@/lib/map-tiles";

/** Fond de carte à utiliser par l'app mobile et le site (clé côté serveur). */
export async function GET() {
  // Lu à chaque requête : une clé ajoutée au .env s’applique au redémarrage, sans rebuild.
  await connection();
  return NextResponse.json(
    { tiles: mapTileConfig(), fallback: OSM_TILES },
    { headers: { "Cache-Control": "public, max-age=600, s-maxage=600" } },
  );
}
