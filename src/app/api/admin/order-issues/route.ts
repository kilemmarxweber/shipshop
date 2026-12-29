import { NextResponse } from "next/server";
import type { OrderIssueStatus } from "@/generated/prisma/client";
import { ISSUE_TYPE_LABELS } from "@/lib/handover";
import { issueFiles } from "@/lib/issue-return";
import { prisma, withDbRetry } from "@/lib/prisma";
import { requirePlatformSession } from "@/lib/tickets/auth";

const OPEN: OrderIssueStatus[] = ["OPEN", "SELLER_REPLIED"];

/**
 * Signalements après remise, pour l'équipe Kwetu Shop.
 * `?status=open` : à trancher ; `closed` : clos par la boutique ou l'équipe ;
 * `refunds` : remboursements encore en attente de l'argent du vendeur.
 */
export async function GET(req: Request) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const tab = new URL(req.url).searchParams.get("status") ?? "open";
  const issues = await withDbRetry(() =>
    prisma.orderIssue.findMany({
      where:
        tab === "refunds"
          ? { refund: { status: "PENDING_FUNDS" } }
          : tab === "closed"
            ? { status: { notIn: OPEN } }
            : { status: { in: OPEN } },
      orderBy: { createdAt: tab === "closed" ? "desc" : "asc" },
      take: 80,
      include: {
        refund: {
          select: {
            status: true,
            refundCents: true,
            shippingRefundCents: true,
            currency: true,
            dueDeadline: true,
            suspendedAt: true,
            refundedAt: true,
            note: true,
          },
        },
        order: {
          select: {
            id: true,
            status: true,
            fulfillmentType: true,
            productCents: true,
            shippingCents: true,
            buyer: { select: { name: true } },
            shop: { select: { name: true, slug: true } },
            product: { select: { title: true, currency: true } },
            supportRefund: { select: { issueId: true } },
          },
        },
      },
    }),
  );
  const files = await issueFiles(issues);
  return NextResponse.json({
    issues: issues.map((issue) => ({
      id: issue.id,
      ...files.get(issue.id),
      status: issue.status,
      typeLabel: ISSUE_TYPE_LABELS[issue.type] ?? issue.type,
      description: issue.description,
      conversationId: issue.conversationId,
      createdAt: issue.createdAt.toISOString(),
      refund: issue.refund,
      /** Remboursement encore possible sur cette commande. */
      refundable:
        !issue.order.supportRefund &&
        issue.order.status !== "REFUNDED" &&
        issue.order.status !== "CANCELLED",
      order: {
        id: issue.order.id,
        status: issue.order.status,
        delivery: issue.order.fulfillmentType === "DELIVERY",
        productCents: issue.order.productCents,
        shippingCents: issue.order.shippingCents,
        currency: issue.order.product.currency,
        title: issue.order.product.title,
        buyer: issue.order.buyer.name,
        shop: issue.order.shop.name,
        shopSlug: issue.order.shop.slug,
      },
    })),
  });
}
