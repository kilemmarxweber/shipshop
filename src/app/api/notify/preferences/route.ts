import { NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_PREFERENCES } from "@/lib/notify/rules";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const schema = z
  .object({
    enabled: z.boolean(),
    sound: z.boolean(),
    vibration: z.boolean(),
    messages: z.boolean(),
    orders: z.boolean(),
    delivery: z.boolean(),
    followedShops: z.boolean(),
    promotions: z.boolean(),
    sponsored: z.boolean(),
    recommendations: z.boolean(),
    shopStreak: z.boolean(),
    messagePreview: z.boolean(),
    quietStart: z.string().regex(HHMM).nullable(),
    quietEnd: z.string().regex(HHMM).nullable(),
    timezone: z.string().min(3).max(64),
    dailyLimit: z.number().int().min(1).max(50),
  })
  .partial()
  .refine(
    (v) =>
      v.quietStart === undefined ||
      v.quietEnd === undefined ||
      (v.quietStart == null) === (v.quietEnd == null),
    { message: "Heures silencieuses : début et fin requis" },
  );

function validTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function view(row: Partial<typeof DEFAULT_PREFERENCES>) {
  return { ...DEFAULT_PREFERENCES, ...row };
}

const SELECT = {
  enabled: true,
  sound: true,
  vibration: true,
  messages: true,
  orders: true,
  delivery: true,
  followedShops: true,
  promotions: true,
  sponsored: true,
  recommendations: true,
  shopStreak: true,
  messagePreview: true,
  quietStart: true,
  quietEnd: true,
  timezone: true,
  dailyLimit: true,
} as const;

/** Préférences de notification de l'utilisateur connecté (valeurs par défaut si absentes). */
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const row = await withDbRetry(() =>
    prisma.notificationPreference.findUnique({
      where: { userId: session.user.id },
      select: SELECT,
    }),
  );
  return NextResponse.json(
    { preferences: view(row ?? {}) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/** Mise à jour partielle. Les alertes de sécurité ne sont pas désactivables. */
export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Préférences invalides" },
      { status: 400 },
    );
  }
  const data = parsed.data;
  if (data.timezone && !validTimezone(data.timezone)) {
    return NextResponse.json({ error: "Fuseau horaire inconnu" }, { status: 400 });
  }
  const row = await withDbRetry(() =>
    prisma.notificationPreference.upsert({
      where: { userId: session.user.id },
      create: { userId: session.user.id, ...data },
      update: data,
      select: SELECT,
    }),
  );
  return NextResponse.json({ preferences: view(row) });
}
