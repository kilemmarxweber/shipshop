import { after, NextResponse } from "next/server";
import { getDeletionTodos } from "@/lib/account-deletion";
import { createAppNoticesMany } from "@/lib/app-notice";
import { getEmailContactInfo, publicAppUrl } from "@/lib/email/email-layout";
import { hasRealEmail } from "@/lib/email-claim";
import { assertChipShopOwner } from "@/lib/kyc";
import { sendDirectEmail } from "@/lib/messaging/direct";
import { PLATFORM_ROLES } from "@/lib/org-access";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/session";

function unauthenticated() {
  return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
}

async function pendingRequest(userId: string) {
  const row = await withDbRetry(() =>
    prisma.accountDeletionRequest.findUnique({ where: { userId } }),
  );
  return row?.status === "PENDING"
    ? { requestedAt: row.requestedAt.toISOString() }
    : null;
}

/** État de la demande, et ce qui reste ouvert sur le compte. */
export async function GET() {
  const session = await getSession();
  if (!session) return unauthenticated();
  const userId = session.user.id;
  try {
    const [request, todos] = await Promise.all([
      pendingRequest(userId),
      withDbRetry(() => getDeletionTodos(userId)),
    ]);
    return NextResponse.json({
      request,
      todos,
      email: hasRealEmail(session.user.email) ? session.user.email : null,
    });
  } catch (error) {
    console.error("[account-deletion] state", error);
    return NextResponse.json(
      { error: "Impossible de charger l’état du compte" },
      { status: 500 },
    );
  }
}

/** Enregistre la demande, prévient les admins et confirme par e-mail. */
export async function POST() {
  const session = await getSession();
  if (!session) return unauthenticated();
  const { id: userId, name, email } = session.user;

  if (!takeRateLimit(`account-deletion:${userId}`, 5, 60 * 60_000)) {
    return NextResponse.json(
      { error: "Trop de demandes, réessaie plus tard" },
      { status: 429 },
    );
  }

  try {
    const { isOwner, org } = await assertChipShopOwner(userId);
    if (isOwner) {
      return NextResponse.json(
        { error: "Un compte administrateur ne peut pas être supprimé ici" },
        { status: 403 },
      );
    }

    // Double appui : la première demande compte, sans second e-mail.
    const existing = await pendingRequest(userId);
    if (existing) return NextResponse.json({ request: existing });

    const requestedAt = new Date();
    const row = await withDbRetry(() =>
      prisma.accountDeletionRequest.upsert({
        where: { userId },
        create: { userId, requestedAt },
        update: {
          status: "PENDING",
          requestedAt,
          processedAt: null,
          processedById: null,
        },
      }),
    );

    after(async () => {
      const admins = await prisma.member.findMany({
        where: { organizationId: org.id, role: { in: [...PLATFORM_ROLES] } },
        select: { userId: true },
      });
      const adminUrl = "/shops/admin/vendors";
      const contact = getEmailContactInfo().email;
      const realEmail = hasRealEmail(email) ? email : null;
      const results = await Promise.allSettled([
        createAppNoticesMany(
          admins.map((admin) => admin.userId),
          {
            title: "Suppression de compte demandée",
            body: `${name} demande la suppression de son compte.`,
            href: adminUrl,
            dedupePrefix: `account-deletion:${row.id}:${requestedAt.getTime()}`,
          },
        ),
        contact
          ? sendDirectEmail({
              to: contact,
              subject: "Suppression de compte demandée",
              text:
                `${name} demande la suppression de son compte.\n\n` +
                `E-mail : ${realEmail ?? "aucun"}\n` +
                `Identifiant : ${userId}`,
              cta: {
                href: `${publicAppUrl()}${adminUrl}`,
                label: "Ouvrir Vendeurs & clients",
              },
            })
          : null,
        realEmail
          ? sendDirectEmail({
              to: realEmail,
              subject: "Ta demande de suppression de compte",
              text:
                `Bonjour ${name},\n\n` +
                "Nous avons reçu ta demande de suppression de compte Kwetu Shop. " +
                "Tu recevras un e-mail quand ce sera fait.\n\n" +
                "Tu as changé d’avis, ou la demande ne vient pas de toi ? " +
                "Ouvre l’app, puis Paramètres → Compte → Supprimer mon compte " +
                "pour l’annuler.",
            })
          : null,
      ]);
      for (const result of results) {
        if (result.status === "rejected") {
          console.error("[account-deletion] notify", result.reason);
        }
      }
    });

    return NextResponse.json({
      request: { requestedAt: row.requestedAt.toISOString() },
    });
  } catch (error) {
    console.error("[account-deletion] request", error);
    return NextResponse.json(
      { error: "Demande non envoyée, réessaie" },
      { status: 500 },
    );
  }
}

/** L'utilisateur change d'avis tant que la demande n'est pas traitée. */
export async function DELETE() {
  const session = await getSession();
  if (!session) return unauthenticated();
  try {
    await withDbRetry(() =>
      prisma.accountDeletionRequest.updateMany({
        where: { userId: session.user.id, status: "PENDING" },
        data: { status: "CANCELLED" },
      }),
    );
    return NextResponse.json({ request: null });
  } catch (error) {
    console.error("[account-deletion] cancel", error);
    return NextResponse.json(
      { error: "Annulation impossible, réessaie" },
      { status: 500 },
    );
  }
}
