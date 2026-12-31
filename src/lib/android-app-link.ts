import { escapeHtml } from "@/lib/html-escape";

export const ANDROID_PACKAGE = "com.kilemmarxweber.ShipShop";

export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

const SHARED_PATH = /^\/(product|shop|live|pin-reset)\/([A-Za-z0-9_-]{1,80})$/;

const BOT_UA =
  /bot|spider|crawler|slurp|facebookexternalhit|facebot|googlebot|bingbot|linkedinbot|twitterbot|telegrambot|slackbot|discordbot|google-inspectiontool|headlesschrome|googleassociationservice/i;

export function sharedAppPath(pathname: string) {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  const match = SHARED_PATH.exec(path);
  if (!match) return null;
  return `/${match[1]}/${match[2]}`;
}

export function isAndroidHandset(userAgent: string) {
  if (!/Android/i.test(userAgent)) return false;
  if (!/Mozilla\//.test(userAgent)) return false;
  if (BOT_UA.test(userAgent)) return false;
  return true;
}

/**
 * La fiche Play Store répond 404 tant que l'application n'est pas publiée :
 * mettre ANDROID_PLAY_PUBLISHED=1 le jour où elle l'est. Elle ne sert qu'au
 * lien « Installer » : sans l'application, un lien partagé ouvre toujours le site.
 */
export function playStorePublished() {
  return process.env.ANDROID_PLAY_PUBLISHED === "1";
}

/**
 * Certificats qui signent l'application : Android n'ouvre un lien https dans
 * l'application que si le site publie l'un d'eux (assetlinks.json). Ces
 * empreintes sont publiques. ANDROID_SHA256_FINGERPRINTS en ajoute, par exemple
 * celle de « Play App Signing » (Play Console) une fois la fiche en ligne.
 */
const KNOWN_FINGERPRINTS = [
  // Clé EAS : APK et AAB construits par `eas build`.
  "95:FE:C1:2E:54:24:26:81:14:AE:B3:E0:E5:19:03:04:2E:C4:74:91:DD:7D:7A:57:42:D2:D7:2F:87:0B:EB:BB",
  // Clé de débogage du PC de développement : APK montés à la main (KwetuShop.apk).
  // À retirer quand les téléphones sont passés à une version EAS ou Play Store.
  "5B:F5:5A:B1:B2:E5:03:B6:C9:9D:BE:F9:7A:83:68:53:0B:80:01:43:08:A5:18:75:A7:30:CD:DC:22:C9:64:5F",
];

const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

export function androidFingerprints(extra = process.env.ANDROID_SHA256_FINGERPRINTS ?? "") {
  const added = extra
    .split(/[\s,]+/)
    .map((item) => item.trim().toUpperCase())
    .filter((item) => FINGERPRINT.test(item));
  return [...new Set([...KNOWN_FINGERPRINTS, ...added])];
}

function intentPrefix(path: string) {
  return `intent://${path.slice(1)}#Intent;scheme=shipshop;package=${ANDROID_PACKAGE};S.browser_fallback_url=`;
}

export function androidIntentUrl(path: string, fallback: string) {
  return `${intentPrefix(path)}${encodeURIComponent(fallback)};end`;
}

export type ShareVisit = {
  method: string;
  pathname: string;
  web: boolean;
  userAgent: string;
  rsc: boolean;
  prefetch: boolean;
  accept: string;
  secFetchDest: string | null;
};

export type ShareDecision = "open-app" | "website" | "skip";

export function androidShareDecision(visit: ShareVisit): ShareDecision {
  if (visit.method !== "GET" && visit.method !== "HEAD") return "skip";
  if (!sharedAppPath(visit.pathname)) return "skip";
  if (!isAndroidHandset(visit.userAgent)) return "skip";
  if (visit.rsc || visit.prefetch) return "website";
  if (visit.accept.includes("text/x-component")) return "website";
  if (visit.secFetchDest && visit.secFetchDest !== "document") return "website";
  if (visit.web) return "website";
  return "open-app";
}


/** Lien de sécurité : jamais de renvoi vers le Play Store. */
const siteOnly = (path: string) => path.startsWith("/pin-reset/");

export function installPageHtml(path: string, published = playStorePublished() && !siteOnly(path)) {
  const web = `${path}?web=1`;
  const site = escapeHtml(web);
  const text = "Ce lien s’ouvre dans l’application Android si elle est installée. Sinon, continue sur le site.";
  const store = published
    ? `
    <a class="secondary" href="${escapeHtml(PLAY_STORE_URL)}">Installer l’application</a>`
    : "";
  const buttons = `<a class="primary" href="${site}">Continuer sur le site</a>
    <a class="secondary" id="app" href="shipshop://${escapeHtml(path.slice(1))}">Ouvrir dans l’application</a>${store}`;
  // L'application s'ouvre si elle est là ; sinon le téléphone arrive sur la page web du même site.
  const script = `var url = ${JSON.stringify(intentPrefix(path))} + encodeURIComponent(location.origin + ${JSON.stringify(web)}) + ";end";
    document.getElementById("app").href = url;
    location.replace(url);`;
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex" />
  <title>Ouvrir Kwetu Shop</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px calc(24px + env(safe-area-inset-bottom));
      background: #0A0A0F;
      color: #fff;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    main { width: min(100%, 420px); }
    h1 { margin: 0 0 12px; font-size: 28px; line-height: 1.2; font-weight: 700; }
    p { margin: 0 0 24px; color: #A0A0B0; font-size: 16px; line-height: 1.45; }
    a {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 48px;
      margin-top: 12px;
      border-radius: 14px;
      text-decoration: none;
      font-size: 16px;
      font-weight: 700;
    }
    .primary { background: #00D68F; color: #0A0A0F; }
    .secondary { color: #fff; border: 1px solid rgba(127,127,140,0.22); }
  </style>
</head>
<body>
  <main>
    <h1>Ouvre Kwetu Shop</h1>
    <p>${text}</p>
    ${buttons}
  </main>
  <script>${script}</script>
</body>
</html>`;
}
