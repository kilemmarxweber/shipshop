import { NextResponse } from "next/server";
import type { ExternalPlatform } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ platform: string }> };

const PLATFORM_MAP: Record<string, ExternalPlatform> = {
  meta: "FACEBOOK_BUSINESS",
  facebook: "FACEBOOK_BUSINESS",
  "tiktok-shop": "TIKTOK_SHOP",
  tiktok: "TIKTOK_SHOP",
  google: "GOOGLE_MERCHANT",
};

/**
 * Ingest official provider webhooks. Signature verification must be added
 * per-provider before enabling in production.
 */
export async function POST(req: Request, ctx: Ctx) {
  const { platform: raw } = await ctx.params;
  const platform = PLATFORM_MAP[raw.toLowerCase()];
  if (!platform) {
    return NextResponse.json({ error: "Platform inconnue" }, { status: 404 });
  }

  const payload = await req.json().catch(() => ({}));
  const eventType =
    typeof (payload as { object?: string }).object === "string"
      ? String((payload as { object: string }).object)
      : typeof (payload as { type?: string }).type === "string"
        ? String((payload as { type: string }).type)
        : "unknown";

  await prisma.externalWebhookEvent.create({
    data: {
      platform,
      eventType,
      payload: payload as object,
    },
  });

  // Meta webhook verification challenge support (GET handled below separately if needed)
  return NextResponse.json({ received: true });
}

export async function GET(req: Request, ctx: Ctx) {
  const { platform: raw } = await ctx.params;
  if (raw.toLowerCase() !== "meta" && raw.toLowerCase() !== "facebook") {
    return NextResponse.json({ ok: true });
  }
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}
