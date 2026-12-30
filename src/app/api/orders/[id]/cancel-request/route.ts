import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelRequestFailure } from "@/lib/cancel-request/http";
import {
  createCancelRequest,
  viewCancelRequest,
  withdrawCancelRequest,
} from "@/lib/cancel-request/service";
import { getSession } from "@/lib/session";

const schema = z.object({
  reason: z.string().trim().min(5, "Expliquez en quelques mots").max(500),
  code: z
    .enum(["OUT_OF_STOCK", "DEFECTIVE", "DAMAGED", "UNAVAILABLE", "LOGISTICS", "OTHER"])
    .optional(),
});

type Ctx = { params: Promise<{ id: string }> };

async function userId() {
  return (await getSession())?.user.id ?? null;
}

const signIn = () => NextResponse.json({ error: "Non authentifié" }, { status: 401 });

export async function GET(_req: Request, { params }: Ctx) {
  const user = await userId();
  if (!user) return signIn();
  try {
    return NextResponse.json(await viewCancelRequest(user, (await params).id));
  } catch (error) {
    return cancelRequestFailure(error);
  }
}

export async function POST(req: Request, { params }: Ctx) {
  const user = await userId();
  if (!user) return signIn();
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: body.error.issues[0]?.message ?? "Motif invalide" },
      { status: 400 },
    );
  }
  try {
    const request = await createCancelRequest({ userId: user, orderId: (await params).id, ...body.data });
    return NextResponse.json({ ok: true, requestId: request.id });
  } catch (error) {
    return cancelRequestFailure(error);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await userId();
  if (!user) return signIn();
  try {
    await withdrawCancelRequest(user, (await params).id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return cancelRequestFailure(error);
  }
}
