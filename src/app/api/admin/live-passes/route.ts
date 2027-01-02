import { passPrices, passShareBps } from "@/lib/events/live.server";
import { auditFromRequest, writeAudit } from "@/lib/payments/ledger";
import { prisma } from "@/lib/prisma";
import { requirePlatformSession } from "@/lib/tickets/auth";
import { NextResponse } from "next/server";
import { z } from "zod";

const cents = z.number().int().min(0).max(1_000_000);
const schema = z.object({
  dayCents: cents,
  monthCents: cents,
  // Facultatif : une application plus ancienne ne l'envoie pas.
  replayCents: cents.optional(),
  organizerBps: z.number().int().min(0).max(10_000).optional(),
});

const settings = async () => ({ passes: await passPrices(), organizerBps: await passShareBps() });

/** Prix des forfaits des directs (0 = non proposé) et part des artistes. */
export async function GET() {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  return NextResponse.json(await settings());
}

export async function PATCH(req: Request) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Prix invalide" }, { status: 400 });
  const data = {
    liveDayPassCents: parsed.data.dayCents,
    liveMonthPassCents: parsed.data.monthCents,
    ...(parsed.data.replayCents === undefined ? {} : { liveReplayCents: parsed.data.replayCents }),
    ...(parsed.data.organizerBps === undefined ? {} : { liveOrganizerShareBps: parsed.data.organizerBps }),
  };
  const before = await settings();
  await prisma.$transaction(async (tx) => {
    await tx.platformFeeSettings.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
    await writeAudit(tx, {
      ...auditFromRequest(req, auth.session.user.id, "OWNER"),
      action: "LIVE_PASS_PRICES_CHANGED",
      detail: { before, after: parsed.data },
    });
  });
  return NextResponse.json(await settings());
}
