/**
 * Adresses du pont OAuth mobile. Sous /api/ : nginx les envoie directement à
 * Node, sans passer par Anubis (sa page anti-bot bloquait le retour vers l'app).
 * Module sans dépendance : importé par auth, social-link et les routes.
 */
export const MOBILE_CALLBACK_PATH = "/api/mobile-auth/callback";
export const MOBILE_AUTHORIZE_PATH = "/api/mobile-auth/authorize";
/** Ancienne adresse, envoyée par les versions de l'app déjà installées. */
export const LEGACY_MOBILE_CALLBACK_PATH = "/auth/mobile-callback";

export function isMobileCallbackPath(pathname: string) {
  return (
    pathname.endsWith(MOBILE_CALLBACK_PATH) ||
    pathname.endsWith(LEGACY_MOBILE_CALLBACK_PATH)
  );
}
