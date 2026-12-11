import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { mobileBridgeTarget } from "@/lib/mobile-auth-bridge";

/**
 * Ancienne adresse du pont OAuth mobile (servie derrière Anubis). Le serveur
 * redirige maintenant les apps vers /api/mobile-auth/callback ; cette page
 * reste pour les connexions déjà en cours.
 */
export default async function MobileAuthCallback({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params.set(key, value);
  }
  redirect(await mobileBridgeTarget(params, await headers()));
}
