/** Demandes, avertissements et sanctions vus par la société ; réponses et contestations. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { partnerAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { listActions, partnerReply } from "@/lib/supervision/service";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ id: z.string(), mode: z.enum(["respond", "contest"]), text: z.string().trim().max(1000) });

export function GET(_req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json({ actions: await listActions(id), role: access.role });
  });
}

export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { id } = await ctx.params;
    const access = await partnerAccess(userId, id);
    if (!access.ok) return jsonError(access.status, access.error);
    // La réponse engage la société : l'équipe Kuetu Shop ne l'écrit pas à sa place.
    if (access.role !== "partner") return jsonError(403, "Réservé aux responsables de la société", "FORBIDDEN");
    const input = schema.parse(await readJson(req));
    await partnerReply(id, userId, input.id, input.text, input.mode);
    return NextResponse.json({ actions: await listActions(id), role: access.role });
  });
}
