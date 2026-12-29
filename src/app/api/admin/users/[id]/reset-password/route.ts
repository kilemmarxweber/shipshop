import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { hashPassword } from "better-auth/crypto";
import { getAppName } from "@/lib/app-name";
import { runInBackground } from "@/lib/background";
import { assertChipShopOwner } from "@/lib/kyc";
import { canResetPassword } from "@/lib/org-access";
import {
  passwordResetHtml,
  passwordResetMessage,
  sendDirectEmail,
  sendDirectSms,
  sendDirectWhatsapp,
} from "@/lib/messaging/direct";
import {
  expiresAtDaysFromNow,
  passwordForceChangeIdentifier,
} from "@/lib/password-reset";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

function generatePassword(length = 12) {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%";
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}

/** Owner plateforme : reset MDP + envoi e-mail + WhatsApp (SMS en secours). */
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner, role } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kwetu Shop" },
      { status: 403 },
    );
  }

  const { id: userId } = await ctx.params;

  try {
    const target = await assertChipShopOwner(userId);
    if (!canResetPassword(role, target.role)) {
      return NextResponse.json(
        {
          error:
            target.role === "owner"
              ? "Le mot de passe d'un owner se change avec « Mot de passe oublié »"
              : "Seul l'owner peut réinitialiser le mot de passe d'un admin",
        },
        { status: 403 },
      );
    }

    const user = await withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
        },
      }),
    );
    if (!user) {
      return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    }

    const temporaryPassword = generatePassword(12);
    const hashed = await hashPassword(temporaryPassword);

    await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const account = await tx.account.findFirst({
          where: {
            userId: user.id,
            providerId: "credential",
          },
        });
        if (account) {
          await tx.account.update({
            where: { id: account.id },
            data: { password: hashed },
          });
        } else {
          await tx.account.create({
            data: {
              userId: user.id,
              accountId: user.id,
              providerId: "credential",
              password: hashed,
            },
          });
        }
        // Force reconnexion
        await tx.session.deleteMany({ where: { userId: user.id } });
        await tx.verification.deleteMany({
          where: { identifier: passwordForceChangeIdentifier(user.id) },
        });
        await tx.verification.create({
          data: {
            identifier: passwordForceChangeIdentifier(user.id),
            value: "REQUIRED",
            expiresAt: expiresAtDaysFromNow(),
          },
        });
      }),
    );

    const body = passwordResetMessage({
      name: user.name,
      email: user.email,
      password: temporaryPassword,
    });

    const phone = reachablePhone(user.phone);
    const loginUrl = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "http://localhost:3000"}/auth/login`;

    // Envoi après la réponse : l'admin récupère tout de suite le mot de passe
    // provisoire. Résultat de chaque canal dans les logs du serveur.
    runInBackground(`reset admin ${user.id}`, async () => {
      const results: string[] = [];
      const note = (channel: string, cause?: unknown) =>
        results.push(
          cause === undefined
            ? `${channel} ok`
            : `${channel} échec (${cause instanceof Error ? cause.message : "inconnu"})`,
        );
      await Promise.all([
        sendDirectEmail({
          to: user.email,
          subject: `${getAppName()} — nouveau mot de passe`,
          title: "Nouveau mot de passe",
          text: body,
          html: passwordResetHtml({
            name: user.name,
            email: user.email,
            password: temporaryPassword,
          }),
          cta: { href: loginUrl, label: "Se connecter" },
        }).then(
          () => note("e-mail"),
          (cause) => note("e-mail", cause),
        ),
        phone
          ? sendDirectWhatsapp(phone, body).then(
              () => note("WhatsApp"),
              async (cause) => {
                note("WhatsApp", cause);
                await sendDirectSms(phone, body).then(
                  () => note("SMS"),
                  (smsCause) => note("SMS", smsCause),
                );
              },
            )
          : null,
      ]);
      console.log(`[admin-reset] ${user.id} : ${results.join(" · ")}`);
    });

    return NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone,
      },
      temporaryPassword,
      forcePasswordChange: true,
      sending: phone ? ["email", "whatsapp"] : ["email"],
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Reset impossible";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
