import { auth } from "@/lib/auth";
import {
  MOBILE_AUTHORIZE_PATH,
  MOBILE_CALLBACK_PATH,
  isMobileCallbackPath,
} from "@/lib/mobile-auth-paths";
import { ACCESS_TEMPORARILY_LIMITED_FR } from "@/lib/security/user-messages";
import {
  attachSocialLinkTicket,
  currentPendingSocialLink,
  runWithSocialLinkScope,
} from "@/lib/social-link";
import { toNextJsHandler } from "better-auth/next-js";

const handler = toNextJsHandler(auth);

function socialProviderConfigured(provider: string) {
  if (provider === "google") {
    return Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() &&
        process.env.GOOGLE_CLIENT_SECRET?.trim(),
    );
  }
  if (provider === "facebook") {
    return Boolean(
      process.env.FACEBOOK_CLIENT_ID?.trim() &&
        process.env.FACEBOOK_CLIENT_SECRET?.trim(),
    );
  }
  if (provider === "tiktok") {
    return Boolean(
      process.env.TIKTOK_CLIENT_KEY?.trim() &&
        process.env.TIKTOK_CLIENT_SECRET?.trim(),
    );
  }
  return false;
}

async function guardSocialProvider(request: Request) {
  const url = new URL(request.url);
  if (!url.pathname.includes("/api/auth/sign-in/social")) return null;

  let provider = url.searchParams.get("provider")?.trim().toLowerCase() ?? "";

  // /api/auth/sign-in/social/:provider
  if (!provider) {
    const parts = url.pathname.split("/").filter(Boolean);
    const idx = parts.findIndex((part) => part === "social");
    if (idx >= 0 && parts[idx + 1]) {
      provider = parts[idx + 1]!.trim().toLowerCase();
    }
  }

  // Body JSON
  if (!provider) {
    const body = await request.clone().json().catch(() => null);
    provider = String(
      body && typeof body === "object" && "provider" in body
        ? (body as { provider?: unknown }).provider ?? ""
        : "",
    )
      .trim()
      .toLowerCase();
  }

  // Body x-www-form-urlencoded / form-data
  if (!provider) {
    const form = await request.clone().formData().catch(() => null);
    provider = String(form?.get("provider") ?? "")
      .trim()
      .toLowerCase();
  }

  if (!provider) return null;
  if (socialProviderConfigured(provider)) return null;
  return new Response(
    JSON.stringify({
      error: "Provider non configuré",
      code: "NOT_CONFIGURED",
      provider,
    }),
    {
      status: 503,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    },
  );
}

/** Better Auth renvoie un message anglais figé sur 429 — on le remplace. */
async function withFrenchRateLimit(
  request: Request,
  run: (req: Request) => Promise<Response>,
) {
  const response = await run(request);
  if (response.status !== 429) return response;

  const retryAfter =
    response.headers.get("X-Retry-After") ??
    response.headers.get("Retry-After") ??
    "60";

  const headers = new Headers(response.headers);
  headers.set("Content-Type", "application/json");
  headers.set("Retry-After", retryAfter);
  headers.set("Cache-Control", "no-store");

  return new Response(
    JSON.stringify({
      message: ACCESS_TEMPORARILY_LIMITED_FR,
      error: ACCESS_TEMPORARILY_LIMITED_FR,
      code: "RATE_LIMITED",
    }),
    {
      status: 429,
      statusText: "Too Many Requests",
      headers,
    },
  );
}

/**
 * Les versions de l'app déjà installées n'envoient pas errorCallbackURL (un
 * refus restait sur une page d'erreur du navigateur) ni mode=link (la liaison
 * relisait la session du navigateur). On complète leur requête ici.
 */
async function withMobileBridgeDefaults(
  request: Request,
): Promise<{ request: Request; mobileOrigin: string | null }> {
  const plain = { request, mobileOrigin: null };
  const { pathname } = new URL(request.url);
  const isSignIn = pathname.endsWith("/sign-in/social");
  const isLink = pathname.endsWith("/link-social");
  if (request.method !== "POST" || (!isSignIn && !isLink)) return plain;
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return plain;
  }
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.callbackURL !== "string") return plain;
  let callback: URL;
  try {
    callback = new URL(body.callbackURL);
  } catch {
    return plain;
  }
  if (!isMobileCallbackPath(callback.pathname)) return plain;
  // Pont sous /api/ (hors Anubis), même pour les apps qui envoient l'ancienne
  // adresse /auth/mobile-callback.
  callback.pathname = MOBILE_CALLBACK_PATH;
  if (isLink && !callback.searchParams.has("mode")) {
    callback.searchParams.set("mode", "link");
  }
  const next: Record<string, unknown> = {
    ...body,
    callbackURL: callback.toString(),
  };
  // Erreurs vers le même pont, pour revenir dans l'app.
  next.errorCallbackURL = callback.toString();
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return {
    request: new Request(request.url, {
      method: "POST",
      headers,
      body: JSON.stringify(next),
    }),
    mobileOrigin: callback.origin,
  };
}

/**
 * Le cookie « state » posé au démarrage arrive dans l'app (fetch), pas dans
 * le navigateur qui fera le retour OAuth : Better Auth y refuserait le retour
 * (state_mismatch). L'URL renvoyée passe donc par /api/mobile-auth/authorize,
 * qui pose ce cookie dans le navigateur avant d'ouvrir le réseau social.
 */
async function routeThroughMobileAuthorize(response: Response, origin: string) {
  if (response.status !== 200) return response;
  const stateCookie = response.headers
    .getSetCookie()
    .map((line) => {
      const pair = line.split(";")[0] ?? "";
      const eq = pair.indexOf("=");
      return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim() };
    })
    .find((cookie) => /^(__Secure-)?better-auth\.state$/.test(cookie.name));
  if (!stateCookie?.value) return response;
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.url !== "string") return response;

  const proxy = new URL(MOBILE_AUTHORIZE_PATH, origin);
  proxy.searchParams.set("to", body.url);
  proxy.searchParams.set("n", stateCookie.name);
  proxy.searchParams.set("v", stateCookie.value);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify({ ...body, url: proxy.toString() }), {
    status: response.status,
    headers,
  });
}

/**
 * Callback Google/Facebook refusé (account_not_linked) : le profil noté pendant
 * la requête devient un ticket « Relier à ton compte » pour l'app.
 */
function withSocialLink(run: () => Promise<Response>) {
  return runWithSocialLinkScope(async () =>
    attachSocialLinkTicket(await run(), currentPendingSocialLink()),
  );
}

export async function GET(request: Request) {
  const blocked = await guardSocialProvider(request);
  if (blocked) return blocked;
  return withSocialLink(() =>
    withFrenchRateLimit(request, (req) => handler.GET(req)),
  );
}

export async function POST(request: Request) {
  const blocked = await guardSocialProvider(request);
  if (blocked) return blocked;
  const { request: prepared, mobileOrigin } =
    await withMobileBridgeDefaults(request);
  const response = await withSocialLink(() =>
    withFrenchRateLimit(prepared, (req) => handler.POST(req)),
  );
  return mobileOrigin
    ? routeThroughMobileAuthorize(response, mobileOrigin)
    : response;
}
