import { NextResponse } from "next/server";
import { z } from "zod";
import {
  labelBlocker,
  loadOrderForLabel,
  parcelContents,
  prepareParcelLabel,
  recordManualHandoff,
  setParcelContents,
  staffLabelView,
} from "@/lib/delivery/parcel-label";
import { DeliveryError } from "@/lib/delivery/service";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  /** true (défaut) : le colis est prêt à être récupéré. */
  ready: z.boolean().optional().default(true),
  /** Livreur sans l'application : remise ou retour, étiquette à l'appui. */
  handoff: z.enum(["out", "back"]).optional(),
  scan: z.string().max(200).optional(),
  /** Autres articles emballés dans le même colis. */
  group: z.array(z.string().min(1)).max(50).optional(),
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
  // Étiquette = preuve de retrait : boutique (propriétaire) et équipe Kwetu Shop.
  // Entre villes, le partenaire de destination détient le colis.
  const companyId = order.handover?.shipment?.partner?.companyId;
  const holds =
    (await canStaffShop(session.user.id, order.shopId, "orders.manage")) ||
    (companyId
      ? Boolean(
          await prisma.courierCompanyMember.findUnique({
            where: { companyId_userId: { companyId, userId: session.user.id } },
            select: { id: true },
          }),
        )
      : false);
  if (!holds) {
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
    // Collecte entre boutiques : le livreur est celui de la mission.
    hasCourier: Boolean(order.courierId || (order.collectMission && !order.collectMission.refundedAt && order.collectMission.courierId)),
    courierWithoutApp: Boolean(order.courierId && !order.courier?.userId),
    pickedUp: Boolean(order.courierPickedUpAt),
    returned: Boolean(order.returnedAt),
    ...(await parcelContents(order)),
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
    if (parsed.data.handoff) {
      await recordManualHandoff({
        order: access.order,
        userId: access.userId,
        direction: parsed.data.handoff,
        scan: parsed.data.scan ?? "",
      });
      return NextResponse.json({ ok: true });
    }
    if (parsed.data.group) {
      await setParcelContents({ order: access.order, userId: access.userId, orderIds: parsed.data.group });
      return NextResponse.json({ ok: true });
    }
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
