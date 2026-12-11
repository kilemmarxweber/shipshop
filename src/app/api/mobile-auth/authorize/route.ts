import { NextResponse } from "next/server";

/**
 * Étape navigateur de la connexion sociale mobile.
 *
 * L'app démarre la connexion par fetch : le cookie « state » de Better Auth
 * arrive dans l'app, pas dans le navigateur qui reviendra de TikTok / Google /
 * Facebook — Better Auth y refuserait alors le retour (state_mismatch).
 * Le navigateur ouvre donc d'abord cette URL : elle y pose ce cookie puis
 * redirige vers le réseau. Même principe que l'« authorization proxy » du
 * plugin Expo de Better Auth. Sous /api/ pour échapper à la page anti-bot
 * d'Anubis, qui casserait l'onglet de connexion.
 */

const PROVIDER_HOSTS = new Set([
  "www.tiktok.com",
  "accounts.google.com",
  "www.facebook.com",
  "facebook.com",
  "m.facebook.com",
]);
const COOKIE_NAME = /^(__Secure-)?better-auth\.state$/;
const COOKIE_VALUE = /^[A-Za-z0-9._~%+/=-]{20,400}$/;

function invalid() {
  return new NextResponse("Lien de connexion invalide. Réessaie depuis l’app.", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const name = params.get("n") ?? "";
  const value = params.get("v") ?? "";
  let target: URL;
  try {
    target = new URL(params.get("to") ?? "");
  } catch {
    return invalid();
  }
  const state = target.searchParams.get("state");
  // Pas de redirection ouverte : seulement les pages d'autorisation connues,
  // et un cookie qui correspond bien au state de cette autorisation.
  if (
    target.protocol !== "https:" ||
    !PROVIDER_HOSTS.has(target.hostname) ||
    !state ||
    !COOKIE_NAME.test(name) ||
    !COOKIE_VALUE.test(value) ||
    !value.startsWith(`${state}.`)
  ) {
    return invalid();
  }

  const secure = name.startsWith("__Secure-") ? "; Secure" : "";
  const res = new NextResponse(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  res.headers.append(
    "Set-Cookie",
    `${name}=${value}; Max-Age=300; Path=/; HttpOnly; SameSite=Lax${secure}`,
  );
  return res;
}
