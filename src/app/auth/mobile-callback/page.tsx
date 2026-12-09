import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { sessionHeaders } from "@/lib/session";
import { isLinkProvider, isTicket } from "@/lib/social-link";

/**
 * Pont OAuth mobile : après Better Auth social callback, redirige vers
 * shipshop://auth/callback?token=… pour que l’app stocke le bearer.
 */
export default async function MobileAuthCallback({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    error_description?: string;
    /** Ticket « Relier à ton compte » (e-mail déjà inscrit). */
    link?: string;
    provider?: string;
    /** Liaison depuis l'app connectée : pas de session à renvoyer. */
    mode?: string;
  }>;
}) {
  const params = await searchParams;
  if (params.error) {
    const out = new URLSearchParams({
      error: params.error_description || params.error || "oauth_error",
    });
    if (isTicket(params.link) && isLinkProvider(params.provider)) {
      out.set("link", params.link);
      out.set("provider", params.provider);
    }
    redirect(`shipshop://auth/callback?${out.toString()}`);
  }

  // Après link-social, le navigateur n'a pas la session de l'app : lire ses
  // cookies renverrait au mieux une erreur, au pire un autre compte.
  if (params.mode === "link") {
    redirect("shipshop://auth/callback?linked=1");
  }

  const requestHeaders = sessionHeaders(await headers());
  const session = await auth.api.getSession({ headers: requestHeaders }).catch(
    () => null,
  );

  if (!session?.session?.token) {
    redirect(
      `shipshop://auth/callback?error=${encodeURIComponent("session_missing")}`,
    );
  }

  redirect(
    `shipshop://auth/callback?token=${encodeURIComponent(session.session.token)}`,
  );
}
