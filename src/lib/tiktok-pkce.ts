import { createHash } from "node:crypto";

/**
 * TikTok Desktop / loopback Login Kit expects hex SHA-256 of the verifier
 * (not RFC 7636 base64url). Web Login Kit (HTTPS public redirect) does not
 * use PKCE — Better Auth issue #3114 was fixed with HTTPS alone.
 *
 * @see https://developers.tiktok.com/doc/login-kit-desktop/
 */
export function tiktokCodeChallenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "utf8").digest("hex");
}

export function isTikTokAuthorizeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "www.tiktok.com" &&
      parsed.pathname.includes("/auth/authorize")
    );
  } catch {
    return false;
  }
}

/** Loopback redirects → Desktop Login Kit → PKCE required. */
export function tiktokRedirectNeedsPkce(redirectUri: string | null): boolean {
  if (!redirectUri) return false;
  try {
    const host = new URL(redirectUri).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function applyTikTokPkceToAuthorizeUrl(
  authorizeUrl: string,
  codeVerifier: string,
): string {
  const url = new URL(authorizeUrl);
  if (url.searchParams.has("code_challenge")) return authorizeUrl;

  const redirectUri = url.searchParams.get("redirect_uri");
  if (!tiktokRedirectNeedsPkce(redirectUri)) return authorizeUrl;

  url.searchParams.set("code_challenge", tiktokCodeChallenge(codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}
