import { NextResponse } from "next/server";
import { z } from "zod";
import { planRound } from "@/lib/delivery/round";

const schema = z.object({
  shopIds: z.array(z.string().min(1).max(80)).min(2).max(30),
  cityId: z.string().max(80).optional().nullable(),
  city: z.string().max(80).optional().nullable(),
  commune: z.string().max(120).optional().nullable(),
  lat: z.number().optional().nullable(),
  lng: z.number().optional().nullable(),
});

/** Prix unique d'une tournée, tel qu'il sera facturé au paiement du panier. */
export async function POST(req: Request) {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  try {
    const round = await planRound(body.data);
    return NextResponse.json({
      round: round && {
        shopIds: round.stops.map((stop) => stop.shopId),
        totalCents: round.totalCents,
        distanceKm: round.distanceKm,
      },
    });
  } catch (error) {
    console.error("[shipping-round]", error);
    return NextResponse.json({ error: "Devis transport impossible" }, { status: 500 });
  }
}
