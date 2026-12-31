/**
 * Appareils qui valident avec le PIN. L'identifiant vient du client (il n'est
 * pas lié au matériel) : il sert à avertir et à révoquer, pas à remplacer le PIN.
 */
import { createHash } from "node:crypto";
import { currentBrand } from "@/lib/brand";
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

const APP_LABEL = "Application Kuetu Shop";

/** Nom que le téléphone se donne, envoyé par l'application (encodé). */
function phoneName(req: Request) {
  const raw = req.headers.get("x-shipshop-device");
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).replace(/[\p{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  } catch {
    return null;
  }
}

/** « Chrome sur Windows », « Safari sur iPhone » : d'après l'en-tête du navigateur. */
function browserName(agent: string) {
  const browser = /Edg(e|A|iOS)?\//.test(agent)
    ? "Edge"
    : /OPR\/|Opera/.test(agent)
      ? "Opera"
      : /SamsungBrowser/.test(agent)
        ? "Samsung Internet"
        : /Firefox|FxiOS/.test(agent)
          ? "Firefox"
          : /Chrome|CriOS/.test(agent)
            ? "Chrome"
            : /Safari/.test(agent)
              ? "Safari"
              : "Navigateur";
  const system = /iPhone|iPad|Android|Windows|Mac OS|Linux/.exec(agent)?.[0];
  return system ? `${browser} sur ${system === "Mac OS" ? "Mac" : system}` : browser;
}

export function deviceLabel(req: Request) {
  const name = phoneName(req);
  if (name) return name;
  if (req.headers.get("x-shipshop-client") === "mobile") return APP_LABEL;
  return browserName(req.headers.get("user-agent") ?? "");
}

/** Un nom précis remplace l'ancien ; le nom général ne l'efface pas. */
export const betterLabel = (next: string, stored: string | null) =>
  next === APP_LABEL && stored ? currentBrand(stored) : next;

/** Après une opération réussie : ce que cet appareil a fait en dernier. */
export async function noteDeviceAction(userId: string, deviceHash: string | null, action: string) {
  if (!deviceHash) return;
  const now = new Date();
  await prisma.trustedDevice.updateMany({
    where: { userId, deviceHash },
    data: { lastAction: action, lastActionAt: now, lastSeenAt: now },
  });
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
  const known = await prisma.trustedDevice.findUnique({ where, select: { sessionIds: true, label: true } });
  const label = deviceLabel(req);
  // Déjà répertorié : on ne l'ajoute pas, on met sa ligne à jour.
  if (known) {
    await prisma.trustedDevice.update({
      where,
      data: {
        label: betterLabel(label, known.label),
        lastSeenAt: new Date(),
        sessionIds: [...new Set([...known.sessionIds, sessionId])].slice(-10),
      },
    });
    return;
  }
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
