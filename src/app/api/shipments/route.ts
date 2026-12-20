import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { listShipments } from "@/lib/shipments/service";

/** GET ?shopId=id1,id2&scope=open|done — expéditions des boutiques gérées. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const params = new URL(req.url).searchParams;
  const shopIds = (params.get("shopId") ?? "").split(",").map((id) => id.trim()).filter((id) => id && id !== "all");
  const scope = params.get("scope") === "done" ? "done" : "open";
  return NextResponse.json({ shipments: await listShipments(session.user.id, { shopIds: shopIds.slice(0, 100), scope }) });
}
