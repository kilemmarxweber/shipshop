import { NextResponse } from "next/server";
import { z } from "zod";
import { isExpoPushToken } from "@/lib/notify/expo";
import { isPullToken } from "@/lib/notify/pull-token";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const registerSchema = z.object({
  token: z.string().min(10).max(256),
  platform: z.enum(["ios", "android"]),
  permission: z
    .enum(["granted", "denied", "provisional", "undetermined"])
    .default("granted"),
  deviceName: z.string().max(120).optional().nullable(),
  appVersion: z.string().max(40).optional().nullable(),
  locale: z.string().max(20).optional().nullable(),
  timezone: z.string().max(60).optional().nullable(),
});

/**
 * Enregistre / met à jour le jeton push de l'appareil. Sans jeton push
 * possible (Android sans Firebase), l'app envoie un jeton interne
 * `pull:<uuid>` et vient chercher ses notifications (/api/push/inbox).
 * Un jeton qui change de compte (déconnexion puis connexion d'un autre
 * utilisateur sur le même téléphone) est réattribué au compte courant.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = registerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Jeton invalide" }, { status: 400 });
  }
  const body = parsed.data;
  const pull = isPullToken(body.token);
  if (!pull && !isExpoPushToken(body.token)) {
    return NextResponse.json({ error: "Format de jeton invalide" }, { status: 400 });
  }
  const transport = pull ? "pull" : "expo";
  const enabled = body.permission === "granted" || body.permission === "provisional";
  const device = await withDbRetry(() =>
    prisma.pushDevice.upsert({
      where: { token: body.token },
      create: {
        userId: session.user.id,
        token: body.token,
        platform: body.platform,
        transport,
        permission: body.permission,
        enabled,
        deviceName: body.deviceName ?? null,
        appVersion: body.appVersion ?? null,
        locale: body.locale ?? null,
        timezone: body.timezone ?? null,
      },
      update: {
        userId: session.user.id,
        platform: body.platform,
        permission: body.permission,
        enabled,
        deviceName: body.deviceName ?? null,
        appVersion: body.appVersion ?? null,
        locale: body.locale ?? null,
        timezone: body.timezone ?? null,
        lastSeenAt: new Date(),
        disabledAt: enabled ? null : new Date(),
        disabledReason: enabled ? null : `permission:${body.permission}`,
      },
      select: { id: true, enabled: true },
    }),
  );
  // `userId` : l'app sait à quel compte appartiennent ses notifications.
  return NextResponse.json({ device, userId: session.user.id });
}

const removeSchema = z.object({ token: z.string().min(10).max(256) });

/** Déconnexion : l'appareil ne reçoit plus rien pour ce compte. */
export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const parsed = removeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Jeton manquant" }, { status: 400 });
  }
  const owned = { token: parsed.data.token, userId: session.user.id };
  const result = await withDbRetry(() =>
    prisma.pushDevice.updateMany({
      where: owned,
      data: { enabled: false, disabledAt: new Date(), disabledReason: "signed_out" },
    }),
  );
  // Rien ne doit ressortir à la prochaine connexion sur ce téléphone.
  await withDbRetry(() =>
    prisma.pushDelivery.updateMany({
      where: { status: "WAITING", device: owned },
      data: { status: "EXPIRED" },
    }),
  );
  return NextResponse.json({ ok: true, disabled: result.count });
}
