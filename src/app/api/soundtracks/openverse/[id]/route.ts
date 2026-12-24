import { NextResponse } from "next/server";

import { getSession } from "@/lib/session";
import { musicDetail } from "@/lib/sounds/music-search.server";
import { OpenverseBusyError } from "@/lib/sounds/openverse.server";

/**
 * Fiche d'un son Openverse : titre, auteur, licence, durée, fichier de
 * préécoute, page d'origine, et décision « intégrable » relue à la source.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: "Son introuvable" }, { status: 404 });
  }
  try {
    return NextResponse.json({ item: await musicDetail(id) });
  } catch (error) {
    if (error instanceof OpenverseBusyError) {
      return NextResponse.json({ error: error.message, busy: true }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : "Son introuvable";
    return NextResponse.json({ error: message }, { status: /introuvable/i.test(message) ? 404 : 502 });
  }
}
