import { strict as assert } from "node:assert";

import {
  ANDROID_PACKAGE,
  PLAY_STORE_URL,
  androidFingerprints,
  androidIntentUrl,
  androidShareDecision,
  installPageHtml,
  isAndroidHandset,
  sharedAppPath,
} from "./android-app-link";

const chromeAndroid =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const whatsAppAndroid =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.1.76";

assert.equal(sharedAppPath("/product/clh123abc"), "/product/clh123abc");
assert.equal(sharedAppPath("/shop/ma-boutique/"), "/shop/ma-boutique");
assert.equal(sharedAppPath("/live/clive1"), "/live/clive1");
assert.equal(sharedAppPath("/pin-reset/aB3_x-9"), "/pin-reset/aB3_x-9");
assert.equal(sharedAppPath("/pin-reset"), null);
assert.equal(sharedAppPath("/shops/admin"), null);
assert.equal(sharedAppPath("/product/../admin"), null);
assert.equal(sharedAppPath("/product/a/b"), null);

assert.equal(isAndroidHandset(chromeAndroid), true);
assert.equal(isAndroidHandset(whatsAppAndroid), true);
assert.equal(isAndroidHandset("WhatsApp/2.24.1"), false);
assert.equal(
  isAndroidHandset(
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/41.0.2272.96 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  ),
  false,
);
assert.equal(
  isAndroidHandset(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
  ),
  false,
);

const visit = {
  method: "GET",
  pathname: "/product/abc",
  web: false,
  userAgent: chromeAndroid,
  rsc: false,
  prefetch: false,
  accept: "text/html",
  secFetchDest: "document" as string | null,
};

assert.equal(androidShareDecision(visit), "open-app");
assert.equal(androidShareDecision({ ...visit, web: true }), "website");
assert.equal(androidShareDecision({ ...visit, rsc: true }), "website");
assert.equal(
  androidShareDecision({ ...visit, userAgent: "WhatsApp/2.24.1" }),
  "skip",
);
assert.equal(
  androidShareDecision({ ...visit, pathname: "/api/products/abc" }),
  "skip",
);

const intent = androidIntentUrl("/product/abc", "https://exemple.test/product/abc?web=1");
assert.ok(intent.startsWith("intent://product/abc#Intent;scheme=shipshop;"));
assert.ok(intent.includes(`package=${ANDROID_PACKAGE}`));
assert.ok(intent.endsWith(`S.browser_fallback_url=${encodeURIComponent("https://exemple.test/product/abc?web=1")};end`));

// Publiée ou non : sans l'application, le script envoie vers la page web du même site.
for (const published of [true, false]) {
  const page = installPageHtml("/live/abc", published);
  assert.ok(page.includes('href="/live/abc?web=1"'));
  assert.ok(page.includes("Ouvrir dans l’application"));
  let sent = "";
  const link = { href: "" };
  new Function("location", "document", page.split("<script>")[1]!.split("</script>")[0]!)(
    { origin: "https://exemple.test", replace: (url: string) => (sent = url) },
    { getElementById: () => link },
  );
  assert.ok(sent.startsWith("intent://live/abc#Intent;scheme=shipshop;"));
  assert.ok(sent.includes(`S.browser_fallback_url=${encodeURIComponent("https://exemple.test/live/abc?web=1")};end`));
  assert.equal(sent.includes("play.google.com"), false);
  assert.equal(link.href, sent);
}

// La fiche Play Store n'est proposée qu'une fois publiée (404 avant).
assert.ok(installPageHtml("/live/abc", true).includes(`href="${PLAY_STORE_URL}"`));
assert.equal(installPageHtml("/live/abc", false).includes("play.google.com"), false);

// Empreintes : celles connues, plus celles de l'environnement, sans doublon ni valeur mal formée.
const known = androidFingerprints("");
assert.ok(known.length >= 1);
const play = Array.from({ length: 32 }, () => "AB").join(":");
assert.deepEqual(androidFingerprints(`${play.toLowerCase()}, ${known[0]} pas-une-empreinte`), [...known, play]);

// Annulation d’un PIN : application si elle est là, sinon le site, même une fois publiée.
process.env.ANDROID_PLAY_PUBLISHED = "1";
const cancel = installPageHtml("/pin-reset/abc");
assert.ok(cancel.includes("intent://pin-reset/abc#Intent;scheme=shipshop;"));
assert.ok(cancel.includes('href="/pin-reset/abc?web=1"'));
assert.equal(cancel.includes("play.google.com"), false);
assert.ok(installPageHtml("/live/abc").includes("play.google.com"));
delete process.env.ANDROID_PLAY_PUBLISHED;
