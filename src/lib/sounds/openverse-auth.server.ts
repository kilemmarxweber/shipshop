/**
 * Jeton Openverse pour la recherche de sons. Sans jeton, Openverse limite
 * les appels anonymes par adresse IP (réponse 429) : toute la plateforme
 * partage alors la même petite limite.
 *
 * - OPENVERSE_TOKEN : jeton fixe (prioritaire ; un jeton Openverse expire) ;
 * - OPENVERSE_CLIENT_ID + OPENVERSE_CLIENT_SECRET : application enregistrée
 *   sur Openverse ; le jeton est demandé puis renouvelé automatiquement.
 * Aucune variable : appels anonymes, comme avant.
 */

const TOKEN_URL = "https://api.openverse.org/v1/auth_tokens/token/";

let cached: { token: string; until: number } | null = null;
let pending: Promise<string | undefined> | null = null;

export async function openverseToken(): Promise<string | undefined> {
  const fixed = process.env.OPENVERSE_TOKEN?.trim();
  if (fixed) return fixed;
  const clientId = process.env.OPENVERSE_CLIENT_ID?.trim();
  const clientSecret = process.env.OPENVERSE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  if (cached && Date.now() < cached.until) return cached.token;
  pending ??= requestToken(clientId, clientSecret).finally(() => {
    pending = null;
  });
  return pending;
}

async function requestToken(clientId: string, clientSecret: string) {
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      console.warn(`[openverse] jeton refusé (${res.status}) : recherche anonyme`);
      return undefined;
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return undefined;
    // Renouvelé 5 min avant l'expiration annoncée.
    const seconds = Math.max(60, (json.expires_in ?? 3_600) - 300);
    cached = { token: json.access_token, until: Date.now() + seconds * 1_000 };
    return cached.token;
  } catch {
    return undefined;
  }
}
