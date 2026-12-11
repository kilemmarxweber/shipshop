import { mobileBridgeTarget } from "@/lib/mobile-auth-bridge";

/**
 * Pont OAuth mobile : vraie redirection HTTP vers shipshop://auth/callback,
 * que l'onglet de connexion Android suit pour rouvrir l'app.
 */
export async function GET(req: Request) {
  const target = await mobileBridgeTarget(
    new URL(req.url).searchParams,
    req.headers,
  );
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
