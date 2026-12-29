import { NextResponse } from "next/server";
import { listPlatformUsers, parseAdminUserParams } from "@/lib/admin-users";
import { assertChipShopOwner } from "@/lib/kyc";
import { getSession } from "@/lib/session";

/**
 * Owner plateforme : tous les comptes, filtrés et paginés.
 * `?role=all|client|seller|courier|partner|team&status=all|active|disabled|deletion&q=&page=`
 */
export async function GET(req: Request) {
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

  try {
    const data = await listPlatformUsers(parseAdminUserParams(new URL(req.url).searchParams));
    return NextResponse.json({ ...data, viewer: { id: session.user.id, role } });
  } catch (error) {
    console.error("[admin-users] list", error);
    return NextResponse.json({ error: "Impossible de charger les utilisateurs" }, { status: 500 });
  }
}
