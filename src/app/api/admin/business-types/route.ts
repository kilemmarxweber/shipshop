import { NextResponse } from "next/server";
import {
  createBusinessType,
  createTypeSchema,
  listAdminBusinessTypes,
  untypedShopCount,
} from "@/lib/business/admin.server";
import { businessErrorResponse } from "@/lib/business/business.server";
import { BUSINESS_SECTORS } from "@/lib/business/fields";
import { assertChipShopOwner } from "@/lib/kyc";
import { getSession } from "@/lib/session";

async function team() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return { error: NextResponse.json({ error: "Réservé à l'owner ou à un admin Kuetu Shop" }, { status: 403 }) };
  }
  return { session };
}

/** Tous les types, désactivés compris, avec le nombre de boutiques de chacun. */
export async function GET() {
  const { error } = await team();
  if (error) return error;
  const [types, untypedShops] = await Promise.all([listAdminBusinessTypes(), untypedShopCount()]);
  return NextResponse.json({ sectors: BUSINESS_SECTORS, types, untypedShops });
}

/** Nouveau type, sans toucher au code. */
export async function POST(req: Request) {
  const { error } = await team();
  if (error) return error;
  try {
    const body = createTypeSchema.parse(await req.json());
    return NextResponse.json({ type: await createBusinessType(body) }, { status: 201 });
  } catch (cause) {
    const known = businessErrorResponse(cause);
    if (known) return known;
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Type invalide" }, { status: 400 });
  }
}
