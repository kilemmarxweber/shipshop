import { NextResponse } from "next/server";
import { z } from "zod";
import { requestClientIp } from "@/lib/auth-login-security";
import { loadBoostConfig } from "@/lib/boost/config";
import { processTrackEvents } from "@/lib/boost/track";
import { resolveViewer, viewerHashForInstall } from "@/lib/boost/viewer";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";

/**
 * Suivi ShipBoost : impressions visibles, temps visible, clics, visites boutique.
 *
 * Chaque événement porte le jeton signé reçu avec la carte sponsorisée
 * (`boost.token` dans /api/products). Le serveur vérifie la signature, le
 * visiteur, la fraîcheur, les seuils de visibilité et déduplique : le client
 * ne transmet aucun compteur, il ne peut donc pas manipuler les statistiques.
 *
 * Les anciens événements `{productId, kind}` (sans jeton) sont acceptés mais
 * plus comptés : impossible de les vérifier.
 */
const tokenEvent = z.object({
  t: z.string().min(20).max(260),
  k: z.enum(["impression", "dwell", "click", "shop_visit"]),
  ms: z.number().finite().min(0).max(600_000).optional(),
  r: z.number().finite().min(0).max(100).optional(),
  at: z.number().finite().optional(),
});
const legacyEvent = z.object({
  productId: z.string().min(1).max(64),
  kind: z.enum(["view", "click"]),
});
const schema = z.object({
  events: z.array(z.union([tokenEvent, legacyEvent])).min(1).max(30),
});

export async function POST(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "catalog",
    session,
  });
  if (blocked) return blocked;

  // sendBeacon envoie du text/plain : on lit le corps brut.
  const raw = await req.text().catch(() => "");
  let parsed: z.infer<typeof schema>;
  try {
    parsed = schema.parse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ error: "Événements invalides" }, { status: 400 });
  }

  const events = parsed.events.filter(
    (e): e is z.infer<typeof tokenEvent> => "t" in e,
  );
  const legacy = parsed.events.length - events.length;
  if (!events.length) {
    return NextResponse.json({ ok: true, counted: 0, ignored: legacy });
  }

  const identity = resolveViewer(
    req.headers,
    session?.user.id ?? null,
    requestClientIp({ request: req }),
  );
  // Jeton servi avant la connexion (même téléphone) : identité d'installation.
  const viewers = [identity.viewer];
  const install = req.headers.get("x-shipshop-install-id")?.trim();
  if (identity.kind === "user" && install && /^[A-Za-z0-9_-]{8,80}$/.test(install)) {
    viewers.push(viewerHashForInstall(install));
  }

  const cfg = await loadBoostConfig();
  const result = await processTrackEvents({
    events,
    viewers,
    userId: session?.user.id ?? null,
    platform: identity.platform,
    cfg,
  });
  return NextResponse.json({
    ok: true,
    counted: result.impressions + result.clicks + result.shopVisits + result.dwell,
    ...result,
    ignored: legacy,
  });
}
