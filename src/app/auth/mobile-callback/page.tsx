import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { sessionHeaders } from "@/lib/session";

/**
 * Pont OAuth mobile : après Better Auth social callback, redirige vers
 * shipshop://auth/callback?token=… pour que l’app stocke le bearer.
 */
export default async function MobileAuthCallback({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; error_description?: string }>;
}) {
  const params = await searchParams;
  if (params.error) {
    const msg = encodeURIComponent(
      params.error_description || params.error || "oauth_error",
    );
    redirect(`shipshop://auth/callback?error=${msg}`);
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
