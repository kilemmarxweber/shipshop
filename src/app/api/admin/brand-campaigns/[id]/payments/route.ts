import { NextResponse } from "next/server";
import { z } from "zod";
import { AdPaymentError, cancelAdPayment, recordAdPayment } from "@/lib/ad-payments";
import { requirePlatformSession } from "@/lib/tickets/auth";

const schema = z.object({
  amountCents: z.number().int().min(1).max(1_000_000_000),
  note: z.string().max(200).optional().nullable(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
});

type Ctx = { params: Promise<{ id: string }> };

function failure(error: unknown) {
  if (error instanceof AdPaymentError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("[ad-payments]", error);
  return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
}

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requirePlatformSession();
  if ("error" in auth) return auth.error;
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Montant ou référence invalide" }, { status: 400 });
  }
  const { id } = await params;
  try {
    const result = await recordAdPayment({
      campaignId: id,
      amountCents: body.data.amountCents,
      note: body.data.note?.trim() || null,
      idempotencyKey: body.data.idempotencyKey,
      actorUserId: auth.session.user.id,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await requirePlatformSession();
  if ("error" in auth) return auth.error;
  const paymentId = new URL(req.url).searchParams.get("paymentId");
  if (!paymentId) {
    return NextResponse.json({ error: "Paiement manquant" }, { status: 400 });
  }
  const { id } = await params;
  try {
    await cancelAdPayment({ campaignId: id, paymentId, actorUserId: auth.session.user.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
