import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelRequestFailure } from "@/lib/cancel-request/http";
import {
  confirmParcelBack,
  decideCancelRequest,
  previewCancelRequest,
} from "@/lib/cancel-request/service";
import { requirePlatformSession } from "@/lib/tickets/auth";

const schema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    note: z.string().trim().min(5, "Motif trop court").max(500),
    expectedRefundCents: z.number().int().nonnegative(),
  }),
  z.object({ decision: z.literal("reject"), note: z.string().trim().min(5, "Motif trop court").max(500) }),
  z.object({ decision: z.literal("returned") }),
]);

type Ctx = { params: Promise<{ id: string }> };

/** Montant et effet de l'acceptation, sans rien écrire. */
export async function GET(_req: Request, { params }: Ctx) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ preview: await previewCancelRequest((await params).id) });
  } catch (error) {
    return cancelRequestFailure(error);
  }
}

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: body.error.issues[0]?.message ?? "Données invalides" },
      { status: 400 },
    );
  }
  const { id } = await params;
  const actorUserId = auth.session.user.id;
  try {
    const data = body.data;
    const result =
      data.decision === "returned"
        ? await confirmParcelBack(id, actorUserId)
        : await decideCancelRequest({
            requestId: id,
            actorUserId,
            accept: data.decision === "approve",
            note: data.note,
            expectedRefundCents: data.decision === "approve" ? data.expectedRefundCents : undefined,
          });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return cancelRequestFailure(error);
  }
}
