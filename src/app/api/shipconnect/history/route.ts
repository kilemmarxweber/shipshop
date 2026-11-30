import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const limit = Math.min(
    50,
    Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 20) || 20),
  );

  const [imports, syncs] = await Promise.all([
    prisma.importJob.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        platform: true,
        status: true,
        shopId: true,
        totalItems: true,
        importedItems: true,
        skippedItems: true,
        errorMessage: true,
        createdAt: true,
        completedAt: true,
      },
    }),
    prisma.syncJob.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        connectionId: true,
        mode: true,
        status: true,
        errorMessage: true,
        createdAt: true,
        completedAt: true,
      },
    }),
  ]);

  return NextResponse.json({ imports, syncs });
}
