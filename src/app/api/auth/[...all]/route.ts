import { auth } from "@/lib/auth";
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
async function withMobileBridgeDefaults(request: Request) {
  const { pathname } = new URL(request.url);
  const isSignIn = pathname.endsWith("/sign-in/social");
  const isLink = pathname.endsWith("/link-social");
  if (request.method !== "POST" || (!isSignIn && !isLink)) return request;
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return request;
  }
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.callbackURL !== "string") return request;
  let callback: URL;
  try {
    callback = new URL(body.callbackURL);
  } catch {
    return request;
  }
  if (!callback.pathname.endsWith("/auth/mobile-callback")) return request;
  if (isLink && !callback.searchParams.has("mode")) {
    callback.searchParams.set("mode", "link");
  }
  const next: Record<string, unknown> = {
    ...body,
    callbackURL: callback.toString(),
  };
  if (typeof body.errorCallbackURL !== "string" || !body.errorCallbackURL) {
    next.errorCallbackURL = callback.toString();
  }
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return new Request(request.url, {
    method: "POST",
    headers,
    body: JSON.stringify(next),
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
  const prepared = await withMobileBridgeDefaults(request);
  return withSocialLink(() =>
    withFrenchRateLimit(prepared, (req) => handler.POST(req)),
  );
}
