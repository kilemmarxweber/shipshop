import {
  checkCinetPayTransfer,
  cinetPayAccepted,
  cinetPayRefused,
} from "@/lib/payments/cinetpay";
import { revertUnsentWithdrawal } from "@/lib/payments/revert-withdrawal";
import { prisma } from "@/lib/prisma";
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
    const merchantId = check.merchantTransactionId;
    if (!merchantId) return NextResponse.json({ ok: true });
    const withdrawal = await prisma.withdrawal.findFirst({
      where: { id: { startsWith: merchantId } },
    });
    if (!withdrawal || withdrawal.id.slice(0, 30) !== merchantId) {
      return NextResponse.json({ ok: true });
    }
    if (cinetPayAccepted(check) && withdrawal.status === "PENDING") {
      await prisma.withdrawal.update({
        where: { id: withdrawal.id },
        data: { status: "PAID", paidAt: new Date() },
      });
    } else if (cinetPayRefused(check) && withdrawal.status === "PENDING") {
      await revertUnsentWithdrawal(withdrawal.id);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[cinetpay-transfer-notify]", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
