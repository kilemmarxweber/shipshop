import { NextResponse } from "next/server";
import { z } from "zod";
import {
  labelBlocker,
  loadOrderForLabel,
  prepareParcelLabel,
  staffLabelView,
} from "@/lib/delivery/parcel-label";
import { DeliveryError } from "@/lib/delivery/service";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  /** true (défaut) : le colis est prêt à être récupéré. */
  ready: z.boolean().optional().default(true),
});

async function staffOrder(orderId: string) {
  const session = await getSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  }
  const order = await loadOrderForLabel(orderId);
  if (!order) {
    return { error: NextResponse.json({ error: "Commande introuvable" }, { status: 404 }) };
  }
  // Étiquette = preuve de retrait : boutique (propriétaire) et équipe ShipShop.
  if (!(await canStaffShop(session.user.id, order.shopId))) {
    return { error: NextResponse.json({ error: "Accès refusé" }, { status: 403 }) };
  }
  return { order, userId: session.user.id };
}

/** Étiquette existante (ou null) et possibilité d'en créer une. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await staffOrder(id);
  if ("error" in access) return access.error;
  const { order } = access;
  const blocker = labelBlocker(order);
  return NextResponse.json({
    label: order.parcelLabel ? staffLabelView(order.parcelLabel) : null,
    canPrepare: !blocker,
    blocker: blocker?.code ?? null,
    hasCourier: Boolean(order.courierId),
  });
}

/** La boutique prépare le colis : crée l'étiquette et le marque prêt. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await staffOrder(id);
  if ("error" in access) return access.error;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  try {
    const label = await prepareParcelLabel({
      order: access.order,
      userId: access.userId,
      ready: parsed.data.ready,
    });
    return NextResponse.json({
      ok: true,
      label: staffLabelView(label),
      hasCourier: Boolean(access.order.courierId),
    });
  } catch (error) {
    if (error instanceof DeliveryError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[parcel-label]", error);
    return NextResponse.json({ error: "Étiquette impossible" }, { status: 500 });
  }
}
