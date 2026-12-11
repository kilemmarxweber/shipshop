import { after, NextResponse } from "next/server";
import { z } from "zod";
import {
  AccountDeletionBlockedError,
  deleteAccount,
} from "@/lib/account-deletion";
import { ageProfile, parseBirthDate, phoneCountryIso } from "@/lib/age";
import { assertChipShopOwner } from "@/lib/kyc";
import { sendDirectEmail } from "@/lib/messaging/direct";
import { reactivateUser } from "@/lib/moderation.server";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  isTemporaryPhone,
  normalizeAccountPhone,
  reachablePhone,
} from "@/lib/phone";
import { getSession } from "@/lib/session";

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    name: z.string().min(2).max(120).optional(),
    phone: z.string().max(40).optional().nullable(),
    email: z.string().email().optional(),
    /** Correction d'après la pièce d'identité (AAAA-MM-JJ). */
    dateOfBirth: z.string().max(10).optional(),
  }),
  z.object({
    action: z.literal("archive"),
    reason: z.string().min(2).max(500).optional(),
  }),
  z.object({
    action: z.literal("unarchive"),
  }),
]);

/** Owner plateforme : modifier / archiver / réactiver un utilisateur. */
export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Chip Shop" },
      { status: 403 },
    );
  }

  const { id: userId } = await ctx.params;

  try {
    const body = patchSchema.parse(await req.json());
    const user = await withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          countryCode: true,
          disabledAt: true,
        },
      }),
    );
    if (!user) {
      return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    }

    if (userId === session.user.id) {
      return NextResponse.json(
        { error: "Vous ne pouvez pas modifier votre propre accès ainsi" },
        { status: 400 },
      );
    }

    const targetIsOwner = (await assertChipShopOwner(userId)).isOwner;
    if (targetIsOwner) {
      return NextResponse.json(
        { error: "Impossible d'agir sur un owner / admin plateforme" },
        { status: 403 },
      );
    }

    if (body.action === "update") {
      if (body.email && body.email !== user.email) {
        const taken = await withDbRetry(() =>
          prisma.user.findFirst({
            where: { email: body.email, NOT: { id: userId } },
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
      // Même format que l'inscription, sinon le numéro est introuvable à la
      // connexion (« 0812… » enregistré, « +243812… » recherché).
      let nextPhone: string | null | undefined;
      if (body.phone !== undefined) {
        const raw = body.phone?.trim() ?? "";
        if (!raw) {
          nextPhone = isTemporaryPhone(user.phone) ? undefined : null;
        } else {
          const phone = normalizeAccountPhone(
            raw,
            phoneCountryIso(user.phone) ?? user.countryCode,
          );
          if (!phone) {
            return NextResponse.json(
              { error: "Numéro de téléphone invalide" },
              { status: 400 },
            );
          }
          const taken = await withDbRetry(() =>
            prisma.user.findFirst({
              where: { phone, NOT: { id: userId } },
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
      const birthDate = body.dateOfBirth
        ? parseBirthDate(body.dateOfBirth)
        : undefined;
      if (birthDate === null) {
        return NextResponse.json(
          { error: "Date de naissance invalide (AAAA-MM-JJ)" },
          { status: 400 },
        );
      }
      const updated = await withDbRetry(() =>
        prisma.user.update({
          where: { id: userId },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
            ...(birthDate ? { birthDate } : {}),
            ...(body.email !== undefined ? { email: body.email } : {}),
          },
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            birthDate: true,
            countryCode: true,
            disabledAt: true,
            disabledReason: true,
          },
        }),
      );
      return NextResponse.json({
        ok: true,
        user: {
          ...updated,
          phone: reachablePhone(updated.phone),
          ...ageProfile(updated),
        },
      });
    }

    if (body.action === "archive") {
      const reason = body.reason?.trim() || "Archivé par l'admin plateforme";
      await withDbRetry(() =>
        prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: userId },
            data: {
              disabledAt: new Date(),
              disabledReason: reason,
            },
          });
          await tx.session.deleteMany({ where: { userId } });
        }),
      );
      return NextResponse.json({ ok: true, archived: true });
    }

    if (body.action === "unarchive") {
      await reactivateUser(userId);
      return NextResponse.json({ ok: true, archived: false });
    }

    return NextResponse.json({ error: "Action inconnue" }, { status: 400 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/**
 * Suppression définitive. Un compte avec historique (commandes, paiements…) est
 * anonymisé et sa boutique fermée ; refusée s'il reste une commande ou un solde.
 */
export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Chip Shop" },
      { status: 403 },
    );
  }

  const { id: userId } = await ctx.params;

  try {
    if (userId === session.user.id) {
      return NextResponse.json(
        { error: "Vous ne pouvez pas supprimer votre propre compte" },
        { status: 400 },
      );
    }

    const targetIsOwner = (await assertChipShopOwner(userId)).isOwner;
    if (targetIsOwner) {
      return NextResponse.json(
        { error: "Impossible de supprimer un owner / admin plateforme" },
        { status: 403 },
      );
    }

    const user = await withDbRetry(() =>
      prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
    );
    if (!user) {
      return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    }

    const result = await deleteAccount({
      userId,
      actorUserId: session.user.id,
    });
    if (result.email) {
      const { email, name } = result;
      after(() =>
        sendDirectEmail({
          to: email,
          subject: "Ton compte ShipShop est supprimé",
          text:
            `Bonjour ${name},\n\n` +
            "Ton compte ShipShop et les données associées sont supprimés." +
            (result.mode === "anonymized"
              ? " Tes commandes et écritures financières sont conservées sans ton nom ni tes coordonnées."
              : ""),
        }).catch((error) =>
          console.error("[account-deletion] confirm mail", error),
        ),
      );
    }

    return NextResponse.json({ ok: true, deleted: true, mode: result.mode });
  } catch (error) {
    if (error instanceof AccountDeletionBlockedError) {
      return NextResponse.json(
        { error: error.message, code: "DELETION_BLOCKED", todos: error.todos },
        { status: 409 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Suppression impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
