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
  return withSocialLink(() =>
    withFrenchRateLimit(request, (req) => handler.POST(req)),
  );
}
