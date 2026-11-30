import { connection, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * Postgres joignable + schéma aligné (évite P2022 silencieux en prod).
 * Le détail SQL n'est pas renvoyé.
 */
export async function GET() {
  await connection();
  try {
    await withDbRetry(() => prisma.$queryRaw`SELECT 1`);
    // Colonnes récentes : si migrate deploy oublié → 503 (UptimeRobot / ops).
    await withDbRetry(() =>
      prisma.user.findFirst({
        select: { id: true, liveAccessGrantedAt: true },
        take: 1,
      }),
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    const code =
      error instanceof Prisma.PrismaClientKnownRequestError
        ? error.code
        : undefined;
    const schema =
      code === "P2021" ||
      code === "P2022" ||
      (error instanceof Error &&
        /does not exist|Unknown column|column .* does not exist/i.test(
          error.message,
        ));
    return NextResponse.json(
      { ok: false, ...(schema ? { reason: "schema" } : {}) },
      { status: 503 },
    );
  }
}
