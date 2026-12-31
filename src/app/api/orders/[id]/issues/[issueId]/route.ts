import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { DeliveryError } from "@/lib/delivery/error";
import { ISSUE_STATUS_LABELS } from "@/lib/delivery/event-note";
import { issueFiles, issueReturnMeta } from "@/lib/issue-return";
import { scheduleNewMessagePush } from "@/lib/notify/message-push";
import { notifyItemReturn, scheduleNotice } from "@/lib/notify/order-notices";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { closeRuns, hasOpenRun, receiveBackRun } from "@/lib/shipments/issue-run";
import { canStaffShop } from "@/lib/shop-access";

const patchSchema = z.object({
  action: z.enum(["authorize_return", "confirm_return", "confirm_change", "reject", "resolve"]),
  note: z.string().max(500).optional(),
});

/** Étapes d'un retour : le dossier reste ouvert jusqu'à sa clôture. */
const RETURN_STEP = {
  authorize_return: {
    state: "AUTHORIZED",
    from: "NONE",
    refused: "Le retour est déjà autorisé",
    note: "Retour de l'article autorisé",
    message:
      "↩️ Vous pouvez rapporter l'article au Business, dans son état d'origine. Si vous ne voulez pas vous déplacer, faites venir un livreur depuis votre commande : la course est à vos frais.",
  },
  confirm_return: {
    state: "RECEIVED",
    from: "AUTHORIZED",
    refused: "Autorisez d'abord le retour",
    note: "Article rendu, reçu par le Business",
    message: "📦 Le Business a bien reçu l'article rendu.",
  },
} as const;

const OPEN = ["OPEN", "SELLER_REPLIED"] as const;

/** Étape déjà faite ou pas encore permise : rien n'est enregistré. */
class NotNow extends Error {}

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
 * Vendeur (ou Kuetu Shop) : autorise le retour, confirme la réception de
 * l'article, confirme le changement, rejette ou clôture le signalement.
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

    // Boutique (propriétaire) ou équipe Kuetu Shop : pas « membre de
    // l'organisation », que partagent tous les comptes de l'app.
    const member = await canStaffShop(session.user.id, issue.order.shopId, "orders.manage");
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

    const step = body.action === "authorize_return" || body.action === "confirm_return" ? RETURN_STEP[body.action] : null;
    const nextStatus = step
      ? "SELLER_REPLIED"
      : body.action === "confirm_change"
        ? "CHANGE_CONFIRMED"
        : body.action === "reject"
          ? "REJECTED"
          : "RESOLVED";

    const updated = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Deux réponses en même temps : la deuxième attend ici, puis relit l'état.
        const taken = await tx.orderIssue.updateMany({
          where: { id: issueId, status: { in: [...OPEN] } },
          data: {
            status: nextStatus,
            resolvedAt: step ? null : new Date(),
          },
        });
        if (taken.count !== 1) throw new NotNow("Signalement déjà clôturé");
        const { returnState } = (await issueFiles([issue], tx)).get(issueId)!;
        if (step && returnState !== step.from) {
          throw new NotNow(returnState === "RECEIVED" ? "Le Business a déjà reçu l'article" : step.refused);
        }
        // Retour autorisé : rien n'est accordé tant que la boutique n'a pas l'article.
        if (!step && body.action !== "reject" && returnState === "AUTHORIZED") {
          throw new NotNow("Retour autorisé : confirmez d'abord que vous avez reçu l'article");
        }
        if (body.action === "authorize_return" && (await hasOpenRun(tx, issueId))) {
          throw new NotNow("Une course est déjà en cours pour cet article");
        }
        if (body.action === "confirm_return") await receiveBackRun(tx, issueId);
        if (!step) await closeRuns(tx, issueId, session.user.id);
        const next = await tx.orderIssue.findUniqueOrThrow({ where: { id: issueId } });

        await ackUrgentMessages(tx, issueId);

        let message: { id: string; conversationId: string; body: string } | null = null;
        if (issue.conversationId) {
          const reply = step
            ? `${step.message}${body.note ? `\n${body.note}` : ""}`
            : body.action === "confirm_change"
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
            note: step?.note ?? `Signalement : ${ISSUE_STATUS_LABELS[nextStatus].replace(/^./, (c) => c.toLowerCase())}`,
            actorUserId: session.user.id,
            ...(step ? { meta: issueReturnMeta(issueId, step.state) } : {}),
          },
        });

        return { issue: next, message };
      }),
    );

    if (step) {
      // Le client a quelque chose à faire : sa propre alerte, avec un e-mail.
      scheduleNotice("item return", () => notifyItemReturn(orderId, issueId, step.state, session.user.id));
    } else if (updated.message) {
      // Réponse au signalement : même alerte qu'un message de la boutique.
      scheduleNewMessagePush({
        conversationId: updated.message.conversationId,
        messageId: updated.message.id,
        senderId: session.user.id,
        body: updated.message.body,
      });
    }

    return NextResponse.json({ issue: updated.issue });
  } catch (error) {
    if (error instanceof NotNow) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof DeliveryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
