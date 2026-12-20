import { NextResponse } from "next/server";
import { listCourierDeliveries, parseDeliveryParams } from "@/lib/delivery/history";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { prisma, withDbRetry } from "@/lib/prisma";

/** GET ?state=ongoing|delivered&from=&to=&page= — mes courses, par date. */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const courier = await withDbRetry(() =>
      prisma.courier.findUnique({ where: { userId }, select: { id: true, archivedAt: true, companyId: true } }),
    );
    if (!courier || courier.archivedAt) {
      return jsonError(404, "Compte livreur introuvable", "NOT_FOUND");
    }
    const params = parseDeliveryParams(new URL(req.url).searchParams);
    return NextResponse.json(await listCourierDeliveries(courier.id, params, !courier.companyId));
  });
}
