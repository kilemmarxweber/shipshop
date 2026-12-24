import { NextResponse } from "next/server";
import { isAppCurrency, parseCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  MontageError,
  requestBaseRender,
  requestTextRender,
  type MontageRequest,
} from "@/lib/product-video/jobs.server";
import { montageTexts } from "@/lib/product-video/product.server";

/**
 * Vidéo MP4 du brouillon, fabriquée en arrière-plan pendant la saisie.
 *
 * - Premier « Suivant » du studio : lance la vidéo de base (ou garde celle
 *   déjà lancée si rien n'a changé). Si le modèle, les photos ou le son ont
 *   changé, l'ancien rendu est annulé.
 * - Avec `texts` (titre et prix saisis) : lance aussi d'avance la passe des
 *   textes ; la publication la reprend si les textes n'ont pas changé.
 *
 * Corps : { draftKey, templateId, durationMs, images[], soundtrackId,
 *           soundStartMs, shopId, texts?: { title, priceCents, currency } }
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  const request: MontageRequest = {
    templateId: typeof body.templateId === "string" ? body.templateId : null,
    durationMs: typeof body.durationMs === "number" ? body.durationMs : null,
    images: Array.isArray(body.images) ? (body.images as string[]) : [],
    soundtrackId: typeof body.soundtrackId === "string" ? body.soundtrackId : null,
    soundStartMs: typeof body.soundStartMs === "number" ? body.soundStartMs : null,
    shopId: typeof body.shopId === "string" ? body.shopId : null,
  };
  const draftKey = String(body.draftKey ?? "");
  try {
    const texts = await draftTexts(body.texts, request.shopId ?? null);
    const job = texts
      ? await requestTextRender(session.user.id, draftKey, request, texts)
      : await requestBaseRender(session.user.id, draftKey, request);
    return NextResponse.json({ job });
  } catch (error) {
    if (error instanceof MontageError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[montage/render]", error);
    return NextResponse.json({ error: "Vidéo impossible pour le moment" }, { status: 500 });
  }
}

/**
 * Textes du brouillon, calculés comme à la publication (prix mis en forme
 * par le serveur, nom de la boutique relu en base). null = pas de textes.
 */
async function draftTexts(raw: unknown, shopId: string | null) {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 120) : "";
  const priceCents = Number(input.priceCents);
  if (title.length < 2 || !Number.isInteger(priceCents) || priceCents < 100) return null;
  const currency = typeof input.currency === "string" && isAppCurrency(input.currency) ? input.currency : null;
  const shop = shopId
    ? await withDbRetry(() =>
        prisma.shop.findUnique({ where: { id: shopId }, select: { name: true, currency: true } }),
      )
    : null;
  return montageTexts({
    title,
    priceCents,
    currency: currency ?? parseCurrency(shop?.currency),
    promoPercent: null,
    shopName: shop?.name ?? null,
  });
}
