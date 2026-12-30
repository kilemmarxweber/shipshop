import { NextResponse } from "next/server";
import { CancelRequestError } from "@/lib/cancel-request/service";
import { OrderRefundError } from "@/lib/order-refund";

export function cancelRequestFailure(error: unknown) {
  if (error instanceof CancelRequestError || error instanceof OrderRefundError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  // Refus métier de l'annulation (lib/checkout.ts) : message écrit pour la personne.
  if (error instanceof Error && error.constructor === Error) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  console.error("[cancel-request]", error);
  return NextResponse.json({ error: "Demande impossible pour le moment." }, { status: 500 });
}
