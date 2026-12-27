import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { deviceHashFrom } from "@/lib/security/wallet-pin/device";

/** GET — appareils qui ont validé avec le PIN. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const current = deviceHashFrom(req);
  const rows = await withDbRetry(() =>
    prisma.trustedDevice.findMany({
      where: { userId: session.user.id },
      orderBy: { lastSeenAt: "desc" },
      take: 20,
    }),
  );
  return NextResponse.json({
    devices: rows.map((row) => ({
      id: row.id,
      label: row.label,
      current: row.deviceHash === current,
      lastSeenAt: row.lastSeenAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      revokedAt: row.revokedAt?.toISOString() ?? null,
    })),
  });
}
