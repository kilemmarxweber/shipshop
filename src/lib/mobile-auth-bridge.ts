import { auth } from "@/lib/auth";
import { sessionHeaders } from "@/lib/session";
import { isLinkProvider, isTicket } from "@/lib/social-link";

const APP_CALLBACK = "shipshop://auth/callback";

/**
 * Où renvoyer l'app après le retour Better Auth :
 * shipshop://auth/callback?token=… (ou ?error=…, ?linked=1).
 */
export async function mobileBridgeTarget(
  params: URLSearchParams,
  headers: Headers,
) {
  const error = params.get("error");
  if (error) {
    const out = new URLSearchParams({
      error: params.get("error_description") || error || "oauth_error",
    });
    const link = params.get("link");
    const provider = params.get("provider");
    if (isTicket(link) && isLinkProvider(provider)) {
      out.set("link", link);
      out.set("provider", provider);
    }
    return `${APP_CALLBACK}?${out.toString()}`;
  }

  // Après link-social, le navigateur n'a pas la session de l'app : lire ses
  // cookies renverrait au mieux une erreur, au pire un autre compte.
  if (params.get("mode") === "link") return `${APP_CALLBACK}?linked=1`;

  const session = await auth.api
    .getSession({ headers: sessionHeaders(headers) })
    .catch(() => null);
  if (!session?.session?.token) {
    return `${APP_CALLBACK}?error=${encodeURIComponent("session_missing")}`;
  }
  return `${APP_CALLBACK}?token=${encodeURIComponent(session.session.token)}`;
}
