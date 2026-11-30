import { NextResponse } from "next/server";
import { runAutoSyncForAll } from "@/lib/shipconnect/sync";

export async function POST(req: Request) {
  const expected = process.env.SHIPCONNECT_CRON_SECRET?.trim();
  if (!expected) {
    return NextResponse.json(
      { error: "SHIPCONNECT_CRON_SECRET non configuré" },
      { status: 503 },
    );
  }
  const got =
    req.headers.get("x-shipconnect-cron-secret")?.trim() ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!got || got !== expected) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const results = await runAutoSyncForAll();
  return NextResponse.json({
    ok: true,
    processed: results.length,
    results,
  });
}
