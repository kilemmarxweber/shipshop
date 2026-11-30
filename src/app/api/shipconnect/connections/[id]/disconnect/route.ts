import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { publicConnection } from "@/lib/shipconnect/serialize";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await ctx.params;

  const existing = await prisma.externalConnection.findFirst({
    where: { id, userId: session.user.id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Connexion introuvable" }, { status: 404 });
  }

  const updated = await prisma.externalConnection.update({
    where: { id },
    data: {
      status: "DISCONNECTED",
      accessTokenEnc: null,
      refreshTokenEnc: null,
      tokenExpiresAt: null,
      lastError: null,
    },
  });

  // Login identities: unlink via Better Auth client; here we only clear commerce rows.
  return NextResponse.json({ connection: publicConnection(updated) });
}
