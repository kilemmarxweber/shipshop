import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@/lib/crypto";
import { isSmtpConfigured } from "@/lib/email/smtp";
import {
  ensureMessagingSetup,
  messagingFormState,
} from "@/lib/messaging/config";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { org, config } = await ensureMessagingSetup();
  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kuetu Shop" },
      { status: 403 },
    );
  }

  return NextResponse.json({
    organizationId: org.id,
    config: messagingFormState(config),
    smtpConfigured: isSmtpConfigured(),
  });
}

const patchSchema = z.object({
  whatsappProvider: z.enum(["klambo", "infobip"]).optional(),
  klamboApiKey: z.string().optional().nullable(),
  klamboBaseUrl: z.string().optional(),
  klamboDefaultCountry: z.string().min(2).max(2).optional(),
  smsApiKey: z.string().optional().nullable(),
  smsBaseUrl: z.string().optional(),
  smsSender: z.string().min(2).max(20).optional(),
  waApiKey: z.string().optional().nullable(),
  waBaseUrl: z.string().optional(),
  waFromNumber: z.string().optional().nullable(),
  notifySms: z.boolean().optional(),
  notifyWhatsapp: z.boolean().optional(),
  notifyEmail: z.boolean().optional(),
  brandPrefix: z.string().min(2).max(40).optional(),
});

/** Champs refusés par `patchSchema`, avec leur nom à l'écran. */
const FIELD_ERRORS: Record<string, string> = {
  brandPrefix: "Préfixe marque : entre 2 et 40 caractères",
  klamboDefaultCountry: "Pays Klambo : 2 lettres, par exemple CD",
  smsSender: "Expéditeur SMS : entre 2 et 20 caractères",
  whatsappProvider: "Provider WhatsApp : écris klambo ou infobip",
};

function normalizeBaseUrl(raw: string | undefined, label: string) {
  if (raw === undefined) return undefined;
  const input = raw.trim();
  if (!input) throw new Error(`${label}: URL vide`);
  const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  try {
    const parsed = new URL(candidate);
    return parsed.toString().replace(/\/$/, "");
  } catch {
    throw new Error(`${label}: URL invalide`);
  }
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { org } = await ensureMessagingSetup();
    const { isOwner } = await assertChipShopOwner(session.user.id);
    if (!isOwner) {
      return NextResponse.json(
        { error: "Réservé à l'owner ou à un admin Kuetu Shop" },
        { status: 403 },
      );
    }

    const body = patchSchema.parse(await req.json());
    const data: Record<string, unknown> = {};

    if (body.whatsappProvider) data.whatsappProvider = body.whatsappProvider;
    const klamboBaseUrl = normalizeBaseUrl(body.klamboBaseUrl, "Klambo");
    if (klamboBaseUrl) data.klamboBaseUrl = klamboBaseUrl;
    if (body.klamboDefaultCountry)
      data.klamboDefaultCountry = body.klamboDefaultCountry.toUpperCase();
    const smsBaseUrl = normalizeBaseUrl(body.smsBaseUrl, "Infobip SMS");
    if (smsBaseUrl) data.smsBaseUrl = smsBaseUrl;
    if (body.smsSender) data.smsSender = body.smsSender;
    const waBaseUrl = normalizeBaseUrl(body.waBaseUrl, "Infobip WhatsApp");
    if (waBaseUrl) data.waBaseUrl = waBaseUrl;
    if (body.waFromNumber !== undefined)
      data.waFromNumber = body.waFromNumber?.trim() || null;
    if (body.notifySms !== undefined) data.notifySms = body.notifySms;
    if (body.notifyWhatsapp !== undefined)
      data.notifyWhatsapp = body.notifyWhatsapp;
    if (body.notifyEmail !== undefined) data.notifyEmail = body.notifyEmail;
    if (body.brandPrefix) data.brandPrefix = body.brandPrefix;

    if (body.klamboApiKey?.trim()) {
      data.klamboApiKeyEnc = encryptSecret(body.klamboApiKey.trim());
    }
    if (body.smsApiKey?.trim()) {
      data.smsApiKeyEnc = encryptSecret(body.smsApiKey.trim());
    }
    if (body.waApiKey?.trim()) {
      data.waApiKeyEnc = encryptSecret(body.waApiKey.trim());
    }

    const config = await withDbRetry(() =>
      prisma.messagingConfig.update({
        where: { organizationId: org.id },
        data,
      }),
    );

    return NextResponse.json({
      config: messagingFormState(config),
      smtpConfigured: isSmtpConfigured(),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const field = String(error.issues[0]?.path[0] ?? "");
      return NextResponse.json(
        { error: FIELD_ERRORS[field] ?? "Réglage invalide" },
        { status: 400 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
