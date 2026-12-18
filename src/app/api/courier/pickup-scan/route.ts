import { NextResponse } from "next/server";
import { z } from "zod";
import { scanParcel } from "@/lib/delivery/parcel-label";
import { DeliveryError } from "@/lib/delivery/service";
import { isUploadUrl } from "@/lib/kyc";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";

const schema = z.object({
  /** Contenu du QR (`SHIPSHOP-PARCEL:…`) ou référence saisie (SS-XXXX-XXXX). */
  scan: z.string().min(1).max(300),
  /** false : vérifier et afficher le colis ; true : confirmer le retrait. */
  confirm: z.boolean().optional().default(false),
  proofUrl: z.string().max(500).optional().nullable(),
  note: z.string().max(500).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
});

/**
 * Scanner ShipDelivery : le livreur assigné scanne l'étiquette du colis à la
 * boutique. Tout est vérifié ici (jeton, livreur, annulation, colis prêt,
 * double retrait) ; l'app n'affiche que le résultat.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  // Freine la recherche de références au hasard.
  const limited = await takeDistributedRateLimit(
    `parcel-scan:${session.user.id}`,
    40,
    10 * 60 * 1000,
  );
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Trop de scans, réessayez dans quelques minutes", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    );
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Code colis invalide", code: "PARCEL_INVALID" },
      { status: 400 },
    );
  }
  const body = parsed.data;
  if (body.proofUrl && !isUploadUrl(body.proofUrl)) {
    return NextResponse.json({ error: "Preuve : fichier non reconnu" }, { status: 400 });
  }
  try {
    const result = await scanParcel({
      userId: session.user.id,
      scan: body.scan,
      confirm: body.confirm,
      proofUrl: body.proofUrl,
      note: body.note,
      lat: body.lat,
      lng: body.lng,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json(
        { error: error.message, code: error.code, ...error.details },
        { status: error.status },
      );
    }
    console.error("[pickup-scan]", error);
    return NextResponse.json({ error: "Scan impossible" }, { status: 500 });
  }
}
