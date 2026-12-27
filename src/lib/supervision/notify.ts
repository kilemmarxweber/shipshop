import { SYSTEM_ORG_SLUG } from "@/lib/system-org";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";

export async function platformUserIds() {
  const members = await withDbRetry(() =>
    prisma.member.findMany({
      where: { organization: { slug: SYSTEM_ORG_SLUG }, role: { in: ["owner", "admin"] } },
      select: { userId: true },
    }),
  );
  return members.map((member) => member.userId);
}

export async function companyUserIds(companyId: string) {
  const members = await withDbRetry(() =>
    prisma.courierCompanyMember.findMany({ where: { companyId }, select: { userId: true } }),
  );
  return members.map((member) => member.userId);
}

/** `key` identifie l'événement : il n'est jamais envoyé deux fois. */
export async function tell(userIds: string[], key: string, title: string, body: string, href: string) {
  const ids = [...new Set(userIds)];
  await Promise.all(
    ids.map((userId) =>
      enqueueNotificationSafe({
        userId,
        eventType: "DELIVERY_SUPERVISION",
        category: "delivery",
        priority: "high",
        title,
        body,
        href,
        dedupeKey: `${key}:${userId}`,
        groupKey: "delivery-supervision",
      }),
    ),
  );
  return ids;
}
