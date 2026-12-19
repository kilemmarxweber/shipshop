import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { scheduleNewMessagePush } from "@/lib/notify/message-push";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { canStaffShop } from "@/lib/shop-access";

const patchSchema = z.object({
  action: z.enum(["confirm_change", "reject", "resolve"]),
  note: z.string().max(500).optional(),
});

async function ackUrgentMessages(
  tx: Prisma.TransactionClient,
  issueId: string,
) {
  await tx.message.updateMany({
    where: {
      orderIssueId: issueId,
      isUrgent: true,
      requiresAck: true,
    },
    data: {
      requiresAck: false,
      readAt: new Date(),
    },
  });
}

/**
 * Vendeur confirme le changement / rejette / clôture le signalement.
 * → acquitte les messages urgents (plus « non lus »).
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; issueId: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { id: orderId, issueId } = await params;
    const body = patchSchema.parse(await req.json());

    const issue = await withDbRetry(() =>
      prisma.orderIssue.findUnique({
        where: { id: issueId },
        include: {
          order: {
            include: { shop: { select: { organizationId: true } } },
          },
        },
      }),
    );

    if (!issue || issue.orderId !== orderId) {
      return NextResponse.json(
        { error: "Signalement introuvable" },
        { status: 404 },
      );
    }

    // Boutique (propriétaire) ou équipe ShipShop : pas « membre de
    // l'organisation », que partagent tous les comptes de l'app.
    const member = await canStaffShop(session.user.id, issue.order.shopId);
    if (!member) {
      return NextResponse.json({ error: "Réservé au vendeur" }, { status: 403 });
    }

    if (
      issue.status === "RESOLVED" ||
      issue.status === "REJECTED" ||
      issue.status === "CHANGE_CONFIRMED"
    ) {
      return NextResponse.json(
        { error: "Signalement déjà clôturé" },
        { status: 400 },
      );
    }

    const nextStatus =
      body.action === "confirm_change"
        ? "CHANGE_CONFIRMED"
        : body.action === "reject"
          ? "REJECTED"
          : "RESOLVED";

    const updated = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const next = await tx.orderIssue.update({
          where: { id: issueId },
          data: {
            status: nextStatus,
            resolvedAt: new Date(),
          },
        });

        await ackUrgentMessages(tx, issueId);

        let message: { id: string; conversationId: string; body: string } | null = null;
        if (issue.conversationId) {
          const reply =
            body.action === "confirm_change"
              ? `✅ Changement confirmé par le vendeur.${body.note ? `\n${body.note}` : ""}`
              : body.action === "reject"
                ? `❌ Signalement refusé.${body.note ? `\n${body.note}` : ""}`
                : `✔️ Signalement clôturé.${body.note ? `\n${body.note}` : ""}`;

          message = await tx.message.create({
            data: {
              conversationId: issue.conversationId,
              senderId: session.user.id,
              body: reply,
              kind: "ISSUE_RESOLUTION",
              orderIssueId: issueId,
            },
            select: { id: true, conversationId: true, body: true },
          });
          await tx.conversation.update({
            where: { id: issue.conversationId },
            data: { updatedAt: new Date() },
          });
        }

        await tx.deliveryEvent.create({
          data: {
            orderId,
            status: issue.order.status,
            note: `Signalement → ${nextStatus}`,
            actorUserId: session.user.id,
          },
        });

        return { issue: next, message };
      }),
    );

    // Réponse au signalement : même alerte qu'un message de la boutique.
    if (updated.message) {
      scheduleNewMessagePush({
        conversationId: updated.message.conversationId,
        messageId: updated.message.id,
        senderId: session.user.id,
        body: updated.message.body,
      });
    }

    return NextResponse.json({ issue: updated.issue });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
