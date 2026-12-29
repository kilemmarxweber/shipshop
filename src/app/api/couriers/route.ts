import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { haversineKm } from "@/lib/shipping";
import { getSession } from "@/lib/session";
import { listManagedShops } from "@/lib/delivery-access";

/**
 * Ce qu'un vendeur voit pour choisir un livreur. Jamais les pièces d'identité,
 * l'e-mail ni une position : `lat` / `lng` servent au calcul de distance et ne
 * sortent pas du serveur.
 */
const COURIER_CHOICE = {
  id: true,
  name: true,
  phone: true,
  address: true,
  lat: true,
  lng: true,
  isAvailable: true,
  shopId: true,
  zone: { select: { commune: true, kind: true } },
} as const;

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  // Réservé à ceux qui assignent des livreurs : vendeurs et équipe Kwetu Shop.
  if ((await listManagedShops(session.user.id)).length === 0) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const nearLat = searchParams.get("lat");
  const nearLng = searchParams.get("lng");

  const couriers = await withDbRetry(() =>
    prisma.courier.findMany({
      where: { archivedAt: null },
      select: COURIER_CHOICE,
      orderBy: { name: "asc" },
    }),
  );

  if (nearLat && nearLng) {
    const lat = Number(nearLat);
    const lng = Number(nearLng);
    const ranked = couriers
      .map(({ lat: baseLat, lng: baseLng, ...c }) => ({
        ...c,
        distanceKm: Math.round(haversineKm(lat, lng, baseLat, baseLng) * 10) / 10,
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
    return NextResponse.json({ couriers: ranked });
  }

  // `undefined` : le champ disparaît du JSON.
  return NextResponse.json({
    couriers: couriers.map((c) => ({ ...c, lat: undefined, lng: undefined })),
  });
}
