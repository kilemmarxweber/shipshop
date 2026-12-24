import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import {
  fullTrackKey,
  importCandidate,
  isUsableTrack,
  LEGACY_LIBRARY_ID,
  PreviewOnlyError,
  resolveCandidate,
} from "@/lib/sounds/library.server";

const select = {
  id: true,
  title: true,
  artist: true,
  genre: true,
  durationMs: true,
  audioUrl: true,
  isActive: true,
  source: true,
  verification: true,
  hookMs: true,
  license: true,
  licenseUrl: true,
  creditUrl: true,
} as const;

/**
 * Son choisi dans « Chercher un son ».
 * - `{ sourceKey }` : déjà dans la bibliothèque → réutilisé tel quel ; sinon
 *   (Openverse seulement) la licence est relue à la source, puis le son est
 *   importé une fois.
 * - `{ identifier: "shipshop-library", file: <id> }` (anciennes versions,
 *   son de la bibliothèque) : le son existant, sans copie.
 * - Ancien format `{ identifier, file }` (anciennes versions de l'app,
 *   archive.org) : accepté seulement si ce son a été vérifié à la main et
 *   importé dans la bibliothèque. Les licences archive.org sont déclarées
 *   par n'importe qui et souvent fausses.
 * - `full: true` (éditeur vidéo) : morceau entier (10 min au plus) au lieu
 *   de l'extrait de 60 s, pour choisir soi-même le passage.
 * Un son libre n'est rendu que si sa licence est confirmée chez l'hébergeur
 * (sinon 409 `{ previewOnly, reason, sourceUrl }` : préécoute seulement).
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      sourceKey?: string;
      identifier?: string;
      file?: string;
      full?: boolean;
    };
    // Ancienne version de l'app, son de la bibliothèque : rendu tel quel.
    if (body.identifier === LEGACY_LIBRARY_ID && typeof body.file === "string") {
      const track = await withDbRetry(() =>
        prisma.soundtrack.findUnique({ where: { id: body.file!.slice(0, 64) }, select }),
      );
      if (!track || !isUsableTrack(track)) throw new Error("Son introuvable");
      return NextResponse.json({ soundtrack: { ...track, mood: track.genre ?? "library" } });
    }
    const key =
      typeof body.sourceKey === "string" && body.sourceKey
        ? body.sourceKey.slice(0, 400)
        : `archive:${String(body.identifier ?? "")}:${String(body.file ?? "")}`;
    const full = body.full === true && key.startsWith("openverse:");

    const existing = await withDbRetry(() =>
      prisma.soundtrack.findUnique({ where: { sourceKey: full ? fullTrackKey(key) : key }, select }),
    );
    if (existing && isUsableTrack(existing)) {
      return NextResponse.json({ soundtrack: { ...existing, mood: existing.genre ?? "library" } });
    }
    if (existing?.verification === "BLOCKED") {
      return NextResponse.json(
        { error: "Ce son a été retiré.", previewOnly: true, reason: "son retiré", sourceUrl: existing.creditUrl },
        { status: 409 },
      );
    }
    if (!key.startsWith("openverse:")) {
      return NextResponse.json(
        {
          error:
            "Ce son n'a pas de licence libre vérifiée. Choisis un son de la bibliothèque.",
        },
        { status: 400 },
      );
    }
    const candidate = await resolveCandidate(key);
    const row = await importCandidate(candidate, { full });
    const saved = await withDbRetry(() =>
      prisma.soundtrack.findUnique({ where: { id: row.id }, select }),
    );
    return NextResponse.json({ soundtrack: { ...(saved ?? row), mood: row.genre ?? "library" } });
  } catch (error) {
    if (error instanceof PreviewOnlyError) {
      return NextResponse.json(
        { error: error.message, previewOnly: true, reason: error.reason, sourceUrl: error.sourceUrl },
        { status: 409 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Extrait audio impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
