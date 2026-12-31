import { NextResponse } from "next/server";

import { CreatorError } from "@/lib/creator/creator";

/** Réponse d'une route ShopCreator : message lisible et code stable. */
export function creatorFailure(error: unknown, fallback: string) {
  if (error instanceof CreatorError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  console.error(`[creator] ${fallback}`, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export const unauthenticated = () => NextResponse.json({ error: "Non authentifié" }, { status: 401 });
