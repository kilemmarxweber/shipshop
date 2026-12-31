import { NextResponse } from "next/server";
import { z } from "zod";
import { LotInputError, lotSchemaMessage } from "./lots";

/** Réponse d'erreur des routes de lots (message lisible et code stable). */
export function lotFailure(error: unknown, fallback: string) {
  if (error instanceof LotInputError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: lotSchemaMessage(error), code: "LOT_INVALID" }, { status: 400 });
  }
  console.error("[products/lots]", error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
