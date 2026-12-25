import { checkCinetPayTransfer } from "@/lib/payments/cinetpay";
import { applyCinetPayTransfer } from "@/lib/payments/settle-withdrawal";
import { NextResponse } from "next/server";

/**
 * Webhook CinetPay Transfert — jamais utilisé pour un achat.
 * Anyone can call it: the body only says which transfer to look at, the status
 * is always read back from CinetPay.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const reference = [body?.transaction_id, body?.merchant_transaction_id]
      .find((v) => typeof v === "string" && v.trim()) as string | undefined;
    if (!reference) return NextResponse.json({ ok: true });

    const check = await checkCinetPayTransfer(reference.trim());
    await applyCinetPayTransfer(check);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[cinetpay-transfer-notify]", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
