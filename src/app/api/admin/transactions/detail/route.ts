import { NextResponse } from "next/server";
import { transactionDetail } from "@/lib/admin-transactions/detail";
import { requirePlatformSession } from "@/lib/tickets/auth";

export async function GET(req: Request) {
  const auth = await requirePlatformSession();
  if (auth.error) return auth.error;
  const params = new URL(req.url).searchParams;
  const kind = params.get("kind") ?? "";
  const id = params.get("id") ?? "";
  try {
    const detail = id ? await transactionDetail(kind, id) : null;
    if (!detail) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    return NextResponse.json({ detail });
  } catch (error) {
    console.error("[admin-transactions] detail", error);
    return NextResponse.json({ error: "Détail indisponible pour le moment." }, { status: 500 });
  }
}
