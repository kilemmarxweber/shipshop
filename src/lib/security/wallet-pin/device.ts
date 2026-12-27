/**
 * Appareils qui valident avec le PIN. L'identifiant vient du client (il n'est
 * pas lié au matériel) : il sert à avertir et à révoquer, pas à remplacer le PIN.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";

export const DEVICE_COOKIE = "shipshop_device";

/** Application : identifiant d'installation. Web : cookie posé par le défi. */
export function deviceIdFrom(req: Request) {
  const install = req.headers.get("x-shipshop-install-id")?.trim();
  const cookie = req.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${DEVICE_COOKIE}=`))
    ?.slice(DEVICE_COOKIE.length + 1);
  const id = install || cookie || "";
  return /^[A-Za-z0-9._:-]{8,128}$/.test(id) ? id : null;
}

export const hashDevice = (id: string) => createHash("sha256").update(id).digest("hex");

export function deviceHashFrom(req: Request) {
  const id = deviceIdFrom(req);
  return id ? hashDevice(id) : null;
}

export async function isRevoked(userId: string, deviceHash: string | null) {
  if (!deviceHash) return false;
  const row = await prisma.trustedDevice.findUnique({
    where: { userId_deviceHash: { userId, deviceHash } },
    select: { revokedAt: true },
  });
  return Boolean(row?.revokedAt);
}

function deviceLabel(req: Request) {
  if (req.headers.get("x-shipshop-client") === "mobile") return "Application ShipShop";
  const agent = req.headers.get("user-agent") ?? "";
  const system = /Android|iPhone|iPad|Windows|Mac OS|Linux/.exec(agent)?.[0];
  return system ? `Navigateur (${system})` : "Navigateur";
}

export const deviceCookie = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 400 * 86_400,
};

/**
 * `quiet` : à la création du PIN, l'appareil courant ne mérite pas d'alerte.
 * `newId` : identifiant qu'on vient de poser en cookie sur ce navigateur.
 */
export async function trustDevice(
  req: Request,
  userId: string,
  sessionId: string,
  quiet = false,
  newId?: string,
) {
  const deviceHash = newId ? hashDevice(newId) : deviceHashFrom(req);
  if (!deviceHash) return;
  const where = { userId_deviceHash: { userId, deviceHash } };
  const known = await prisma.trustedDevice.findUnique({ where, select: { sessionIds: true } });
  if (known) {
    await prisma.trustedDevice.update({
      where,
      data: {
        lastSeenAt: new Date(),
        sessionIds: [...new Set([...known.sessionIds, sessionId])].slice(-10),
      },
    });
    return;
  }
  const label = deviceLabel(req);
  const created = await prisma.trustedDevice.createMany({
    data: [{ userId, deviceHash, label, sessionIds: [sessionId] }],
    skipDuplicates: true,
  });
  if (created.count && !quiet) {
    walletSecurityNotice({
      userId,
      event: "wallet_new_device",
      severity: "moderate",
      title: "Nouvel appareil sur ton portefeuille",
      body: `Un paiement a été validé avec ton code PIN depuis un nouvel appareil (${label}). Si ce n'est pas toi, gèle ton portefeuille.`,
      message: true,
    });
  }
}
