import { NextResponse } from "next/server";
import { z } from "zod";
import { disableUserAccount, enableUserAccount, platformTeamIds } from "@/lib/admin-users";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const bodySchema = z.object({
  action: z.enum(["archive", "unarchive"]),
  userIds: z.array(z.string().min(1)).min(1).max(100),
  reason: z.string().trim().min(2).max(500).optional(),
});

/**
 * Owner plateforme : désactiver ou réactiver plusieurs comptes d'un coup.
 * Jamais son propre compte ni celui d'un owner / admin ; les comptes déjà
 * dans l'état voulu sont ignorés.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kwetu Shop" },
      { status: 403 },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  }
  const { action, reason } = parsed.data;
  const ids = [...new Set(parsed.data.userIds)];

  try {
    const [team, users] = await Promise.all([
      platformTeamIds(ids),
      withDbRetry(() =>
        prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, disabledAt: true },
        }),
      ),
    ]);
    const skipped: { id: string; reason: string }[] = [];
    const targets: string[] = [];
    for (const id of ids) {
      const user = users.find((row) => row.id === id);
      if (!user) skipped.push({ id, reason: "Introuvable" });
      else if (id === session.user.id) skipped.push({ id, reason: "Votre propre compte" });
      else if (team.has(id)) skipped.push({ id, reason: "Owner ou admin plateforme" });
      else if (action === "archive" && user.disabledAt) skipped.push({ id, reason: "Déjà désactivé" });
      else if (action === "unarchive" && !user.disabledAt) skipped.push({ id, reason: "Déjà actif" });
      else targets.push(id);
    }

    let done = 0;
    for (const id of targets) {
      try {
        if (action === "archive") {
          await disableUserAccount(id, reason || "Désactivé par l'admin plateforme");
        } else {
          await enableUserAccount(id);
        }
        done += 1;
      } catch (error) {
        console.error("[admin-users] bulk", action, id, error);
        skipped.push({ id, reason: "Échec" });
      }
    }

    return NextResponse.json({ ok: true, done, skipped });
  } catch (error) {
    console.error("[admin-users] bulk", error);
    return NextResponse.json({ error: "Action impossible" }, { status: 500 });
  }
}
