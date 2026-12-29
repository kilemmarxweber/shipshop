import { NextResponse } from "next/server";
import { currentBrand } from "@/lib/brand";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { betterLabel, deviceHashFrom, deviceLabel } from "@/lib/security/wallet-pin/device";
import { groupDevices } from "@/lib/security/wallet-pin/device-list";
import { actionLabel } from "@/lib/security/wallet-pin/operations";

const PAGE_SIZE = 5;

/**
 * GET — appareils qui ont validé avec le PIN, un par ligne, le plus récent
 * d'abord. `?page=` : une page à la fois.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const userId = session.user.id;
  const current = deviceHashFrom(req);
  const rows = await withDbRetry(() =>
    prisma.trustedDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: "desc" }, take: 200 }),
  );

  // L'appareil qui consulte dit son nom : la ligne est mise à jour tout de suite.
  const mine = rows.find((row) => row.deviceHash === current);
  if (mine) {
    const label = betterLabel(deviceLabel(req), mine.label);
    if (label !== mine.label) {
      mine.label = label;
      await prisma.trustedDevice.update({ where: { id: mine.id }, data: { label } });
    }
  }

  const list = groupDevices(rows, current);
  const asked = new URL(req.url).searchParams.get("page");
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(asked)) || 1));
  // Sans `page` : application pas encore à jour, qui attend toute la liste.
  const shown = asked === null ? list.slice(0, 20) : list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return NextResponse.json({
    devices: shown.map((device) => ({
      id: device.id,
      label: device.label && currentBrand(device.label),
      current: device.current,
      lastSeenAt: device.lastSeenAt.toISOString(),
      createdAt: device.createdAt.toISOString(),
      revokedAt: device.revokedAt?.toISOString() ?? null,
      lastAction: actionLabel(device.lastAction),
      lastActionAt: device.lastActionAt?.toISOString() ?? null,
    })),
    page,
    pages,
    total: list.length,
  });
}
