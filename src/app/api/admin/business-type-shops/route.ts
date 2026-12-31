import { NextResponse } from "next/server";
import { assignBusinessType, assignSchema, listShopsOfType, NO_TYPE } from "@/lib/business/assign.server";
import { businessErrorResponse } from "@/lib/business/business.server";
import { clearFeedPools } from "@/lib/feed-foryou";
import { assertChipShopOwner } from "@/lib/kyc";
import { logSecurityEvent } from "@/lib/security/security-events";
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

/** Business d'un type (ou sans type), par pages. */
export async function GET(req: Request) {
  const { error } = await team();
  if (error) return error;
  const params = new URL(req.url).searchParams;
  return NextResponse.json(
    await listShopsOfType({
      from: params.get("from") || NO_TYPE,
      q: params.get("q") ?? "",
      cursor: params.get("cursor"),
    }),
  );
}

/** Attribue (ou retire) un type aux Business choisis. */
export async function POST(req: Request) {
  const { error, session } = await team();
  if (error) return error;
  try {
    const body = assignSchema.parse(await req.json());
    const { updated, ids } = await assignBusinessType(body);
    clearFeedPools();
    // Qui a changé quoi : la décision peut masquer des Business plus tard.
    logSecurityEvent({
      type: "business_type_assigned",
      severity: "info",
      userId: session.user.id,
      detail: { typeId: body.typeId, from: body.from, updated, shopIds: ids, q: body.q ?? null },
    });
    return NextResponse.json({ updated });
  } catch (cause) {
    const known = businessErrorResponse(cause);
    if (known) return known;
    console.error("[business-type-shops]", cause);
    return NextResponse.json({ error: "Attribution impossible" }, { status: 400 });
  }
}
