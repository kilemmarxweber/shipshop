import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { ageProfile, phoneCountryIso } from "@/lib/age";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import { isPlaceholderEmail, placeholderProvider } from "@/lib/email-claim";
import {
  isTemporaryPhone,
  normalizeAccountPhone,
  reachablePhone,
} from "@/lib/phone";
import { getSession } from "@/lib/session";
import { runInBackground } from "@/lib/background";
import { closeReview, findReview, needsReview } from "@/lib/security/account-review";
import { CONTACT_REVIEW_MESSAGE, sendContactToReview } from "@/lib/security/account-review-actions";
import { hasPassword, noticeContactChange, refuseWithoutContactProof } from "@/lib/security/contact-proof";
import { recordContactChange, type ProofKind } from "@/lib/security/contact-review";
import { changesContact, needsContactProof } from "@/lib/security/contact-rules";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { CURRENT_TERMS_VERSION, needsTermsAcceptance } from "@/lib/terms";
import { creatorCodeOf } from "@/lib/creator/creator";
import { isPublicUploadPath } from "@/lib/upload-url";
import { closedSellerMessage } from "@/lib/shop-open";
import { workAccount } from "@/lib/work-account";

const schema = z.object({
  name: z.string().min(2).max(80).optional(),
  email: z.union([z.string().email().max(120), z.literal("")]).optional(),
  phone: z
    .union([z.string().max(24), z.literal(""), z.null()])
    .optional(),
  image: z.string().min(1).max(500).optional().nullable(),
  locale: z.enum(["fr", "en", "pt"]).optional(),
  theme: z.enum(["light", "dark"]).optional(),
  /** Exigés pour changer un numéro ou un e-mail (voir contact-proof). */
  currentPassword: z.string().max(128).optional(),
  securityCode: z.string().max(12).optional(),
});

/**
 * `phone` reste un numéro joignable (panier, portefeuille…). Le numéro
 * provisoire d'un compte créé par e-mail part dans un champ à part.
 */
function phoneFields(phone: string | null | undefined) {
  return {
    phone: reachablePhone(phone),
    temporaryPhone: phone && isTemporaryPhone(phone) ? phone : null,
  };
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const [user, work, closedShopMessage, contactReview] = await Promise.all([
      withDbRetry(() =>
        prisma.user.findUnique({
          where: { id: session.user.id },
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            birthDate: true,
            countryCode: true,
            image: true,
            locale: true,
            theme: true,
            termsVersion: true,
            sellerKyc: { select: { status: true } },
          },
        }),
      ),
      workAccount(session.user.id),
      closedSellerMessage(session.user.id),
      findReview(session.user.id, "contact"),
    ]);
    // Compte TikTok (sans e-mail) : ne pas afficher l'adresse fictive.
    const needsEmail = isPlaceholderEmail(user?.email);
    const { sellerKyc, termsVersion, ...account } = user ?? {
      sellerKyc: null,
      termsVersion: null,
    };
    return NextResponse.json({
      user: user
        ? {
            ...account,
            ...phoneFields(user.phone),
            ...ageProfile(user),
            email: needsEmail ? "" : user.email,
            /** Vérifiée sur la pièce d'identité : seul le support la corrige. */
            birthDateVerified:
              Boolean(user.birthDate) && sellerKyc?.status === "APPROVED",
            /** ShopCreator : code porté par ses liens (`?via=`), null pour un compte hors format. */
            creatorCode: creatorCodeOf(user.id),
          }
        : user,
      needsEmail,
      /** Nouvelles coordonnées qui attendent la validation d'un admin. */
      contactReview: contactReview && { email: contactReview.email, phone: contactReview.phone },
      /** Question obligatoire à poser (ancien compte, réseau social). */
      needsBirthDate: Boolean(user && !user.birthDate),
      /** CGU à accepter (ancien compte ou nouvelle version publiée). */
      needsTerms: Boolean(user) && needsTermsAcceptance(termsVersion),
      terms: { current: CURRENT_TERMS_VERSION, accepted: termsVersion ?? null },
      claimProvider: placeholderProvider(user?.email),
      /** Livreur ou partenaire de livraison : profil et droits adaptés. */
      work: { ...work, closedShopMessage },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Profil indisponible";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = schema.parse(await req.json());
    // Un champ vide ne doit jamais effacer l'e-mail du compte.
    if (body.email === "") body.email = undefined;

    if (body.email) {
      const current = await withDbRetry(() =>
        prisma.user.findUnique({
          where: { id: session.user.id },
          select: { email: true },
        }),
      );
      // Compte TikTok : l'e-mail passe par la vérification par code.
      if (isPlaceholderEmail(current?.email)) {
        return NextResponse.json(
          {
            error: "Vérifie ton e-mail avec le code reçu",
            code: "EMAIL_VERIFY_REQUIRED",
          },
          { status: 409 },
        );
      }
    }

    if (body.email) {
      const email = body.email.trim().toLowerCase();
      if (isPhoneBackedEmail(email)) {
        return NextResponse.json(
          { error: "E-mail invalide" },
          { status: 400 },
        );
      }
      const taken = await withDbRetry(() =>
        prisma.user.findFirst({
          where: {
            email,
            NOT: { id: session.user.id },
          },
          select: { id: true },
        }),
      );
      if (taken) {
        return NextResponse.json(
          { error: "Cet e-mail est déjà utilisé" },
          { status: 409 },
        );
      }
    }

    let nextPhone: string | null | undefined;
    if (body.phone !== undefined) {
      const raw = body.phone?.trim() || "";
      const current = await withDbRetry(() =>
        prisma.user.findUnique({
          where: { id: session.user.id },
          select: { phone: true, countryCode: true },
        }),
      );
      if (!raw) {
        // Champ laissé vide : garder le numéro provisoire s'il y en a un.
        nextPhone = isTemporaryPhone(current?.phone) ? undefined : null;
      } else {
        // Saisi sans indicatif : celui du numéro actuel ou du pays du compte.
        const phone = normalizeAccountPhone(
          raw,
          phoneCountryIso(current?.phone) ?? current?.countryCode,
        );
        if (!phone) {
          return NextResponse.json(
            { error: "Numéro de téléphone invalide" },
            { status: 400 },
          );
        }
        const taken = await withDbRetry(() =>
          prisma.user.findFirst({
            where: { phone, NOT: { id: session.user.id } },
            select: { id: true },
          }),
        );
        if (taken) {
          return NextResponse.json(
            { error: "Ce numéro est déjà utilisé" },
            { status: 409 },
          );
        }
        nextPhone = phone;
      }
    }

    if (body.image !== undefined && body.image !== null) {
      const img = body.image.trim();
      const ok =
        isPublicUploadPath(img) ||
        img.startsWith("http://") ||
        img.startsWith("https://");
      if (!ok) {
        return NextResponse.json(
          { error: "URL d'image invalide" },
          { status: 400 },
        );
      }
    }

    const before = await withDbRetry(() =>
      prisma.user.findUniqueOrThrow({
        where: { id: session.user.id },
        select: { name: true, email: true, phone: true },
      }),
    );
    const next = { email: body.email, phone: nextPhone };
    const contactChanged = changesContact(before, next);
    if (contactChanged) {
      const pending = await refusePendingPasswordChange(session.user.id);
      if (pending) return pending;
    }
    let proof: ProofKind = "none";
    if (needsContactProof(before, next)) {
      const refused = await refuseWithoutContactProof(session.user.id, body);
      if (refused) return refused;
      proof = (await hasPassword(session.user.id)) ? "password" : "code";
    }
    const emailChanged = changesContact(before, { email: body.email });
    /** PIN changé il y a moins de 48 h : un admin valide, le reste du profil s'enregistre. */
    const review = contactChanged && (await needsReview(session.user.id, "contact", before));
    if (review) {
      await sendContactToReview(session.user.id, {
        ...(emailChanged ? { email: body.email!.trim().toLowerCase() } : {}),
        ...(changesContact(before, { phone: nextPhone }) ? { phone: nextPhone } : {}),
      });
    }

    const user = await withDbRetry(() =>
      prisma.user.update({
        where: { id: session.user.id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.email !== undefined && !review
            ? { email: body.email.trim().toLowerCase() }
            : {}),
          // Une nouvelle adresse n'a pas encore été vérifiée.
          ...(emailChanged && !review ? { emailVerified: false } : {}),
          ...(nextPhone !== undefined && !review ? { phone: nextPhone } : {}),
          ...(body.image !== undefined ? { image: body.image } : {}),
          ...(body.locale !== undefined ? { locale: body.locale } : {}),
          ...(body.theme !== undefined ? { theme: body.theme } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          birthDate: true,
          countryCode: true,
          image: true,
          locale: true,
          theme: true,
        },
      }),
    );
    if (contactChanged && !review) {
      await closeReview(session.user.id, "contact");
      // Avec un PIN : sorties d'argent suspendues, visibles par l'admin.
      await recordContactChange({ userId: session.user.id, name: user.name, before, after: user, proof });
      runInBackground("avis coordonnées", () => noticeContactChange(before));
    }
    const needsEmail = isPlaceholderEmail(user.email);
    return NextResponse.json({
      user: {
        ...user,
        ...phoneFields(user.phone),
        ...ageProfile(user),
        email: needsEmail ? "" : user.email,
      },
      needsEmail,
      claimProvider: placeholderProvider(user.email),
      ...(review ? { review: CONTACT_REVIEW_MESSAGE } : {}),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
