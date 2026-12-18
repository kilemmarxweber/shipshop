/** Enveloppe commune des routes « Gestion des utilisateurs ». */
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { peopleRateLimit } from "@/lib/people/access";
import { PeopleError } from "@/lib/people/partners";
import { getSession } from "@/lib/session";

export function jsonError(status: number, error: string, code?: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(code ? { code } : {}), ...extra }, { status });
}

type Handler = (userId: string) => Promise<Response>;

/**
 * Session obligatoire, limite de débit par compte, erreurs traduites en
 * réponses propres (jamais de trace interne renvoyée au client).
 */
export async function peopleRoute(kind: "read" | "write", handler: Handler): Promise<Response> {
  const session = await getSession();
  if (!session) return jsonError(401, "Non authentifié", "UNAUTHENTICATED");
  if (!(await peopleRateLimit(session.user.id, kind))) {
    return jsonError(429, "Trop de requêtes, réessayez dans un instant", "RATE_LIMITED");
  }
  try {
    return await handler(session.user.id);
  } catch (error) {
    if (error instanceof PeopleError) {
      return jsonError(error.status, error.message, error.code, error.extra);
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      return jsonError(400, first?.message ?? "Données invalides", "INVALID", {
        field: first?.path.join(".") || undefined,
      });
    }
    if (error instanceof SyntaxError) return jsonError(400, "Corps JSON invalide", "INVALID");
    console.error("[people]", error);
    return jsonError(500, "Erreur serveur", "SERVER_ERROR");
  }
}

export async function readJson(req: Request) {
  const raw = await req.text();
  if (raw.length > 16_000) throw new PeopleError("Requête trop volumineuse", 413, "TOO_LARGE");
  return raw ? JSON.parse(raw) : {};
}
