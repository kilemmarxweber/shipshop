import { NextResponse } from "next/server";
import { listChats } from "@/lib/delivery/chat";
import { getSession } from "@/lib/session";

/**
 * GET — discussions de livraison de l'utilisateur : comme acheteur, comme
 * livreur de la course, ou comme société du livreur (lecture seule).
 */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const threads = await listChats(session.user.id);
  return NextResponse.json(
    { threads, unread: threads.reduce((sum, row) => sum + row.unread, 0) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
