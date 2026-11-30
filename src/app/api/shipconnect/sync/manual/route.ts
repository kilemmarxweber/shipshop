import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { runConnectionSync } from "@/lib/shipconnect/sync";

const bodySchema = z.object({
  connectionId: z.string().min(1),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Payload invalide" }, { status: 400 });
  }

  try {
    const syncJobId = await runConnectionSync({
      userId: session.user.id,
      connectionId: parsed.data.connectionId,
      mode: "MANUAL",
    });
    return NextResponse.json({ syncJobId, status: "COMPLETED" });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Sync impossible";
    const status =
      message === "PENDING_APPROVAL"
        ? 403
        : message === "CONNECTION_NOT_FOUND"
          ? 404
          : message === "CONNECTOR_DISABLED"
            ? 503
            : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
