import { strict as assert } from "node:assert";

import { acceptLicense } from "./license";
import { checkAudioUrl, isBlockedAddress, UnsafeUrlError } from "./safe-fetch.server";
import { compareAtSource, parseProviderRef, plainText, refFromSourceKey, wikimediaLicense } from "./verify";

// ---------- Page d'origine → hébergeur ----------

assert.deepEqual(parseProviderRef("https://www.jamendo.com/track/858321"), { kind: "jamendo", id: "858321" });
assert.deepEqual(parseProviderRef("https://www.jamendo.com/track/858321/african-smile"), { kind: "jamendo", id: "858321" });
assert.deepEqual(parseProviderRef("https://commons.wikimedia.org/w/index.php?curid=14937945"), {
  kind: "wikimedia",
  pageId: "14937945",
});
assert.deepEqual(parseProviderRef("https://commons.wikimedia.org/wiki/File:Drum_-_Cadence_A.ogg"), {
  kind: "wikimedia",
  title: "File:Drum - Cadence A.ogg",
});
assert.deepEqual(parseProviderRef("http://ccmixter.org/files/raja_ffm/60001"), { kind: "ccmixter", id: "60001" });
assert.deepEqual(parseProviderRef("https://freesound.org/people/someone/sounds/12345/"), { kind: "freesound", id: "12345" });
assert.deepEqual(parseProviderRef("https://archive.org/details/BASERAP_20180210_0120"), {
  kind: "archive",
  identifier: "BASERAP_20180210_0120",
});
assert.equal(parseProviderRef("https://evil.example/track/1"), null);
assert.equal(parseProviderRef("https://jamendo.com.evil.example/track/1"), null);
assert.equal(parseProviderRef("not a url"), null);
assert.equal(parseProviderRef(null), null);
assert.deepEqual(refFromSourceKey("jamendo:858321"), { kind: "jamendo", id: "858321" });
assert.deepEqual(refFromSourceKey("archive:jamendo-398072:01 - file.mp3"), { kind: "archive", identifier: "jamendo-398072" });
assert.equal(refFromSourceKey("openverse:abc"), null);

// ---------- Licences relues à la source ----------

assert.equal(wikimediaLicense({ License: "cc0" }).ok, true);
assert.equal((wikimediaLicense({ License: "cc-by-4.0", LicenseUrl: "https://creativecommons.org/licenses/by/4.0" }) as { code: string }).code, "CC-BY-4.0");
assert.equal(wikimediaLicense({ License: "cc-by-sa-4.0" }).ok, false, "BY-SA refusée");
assert.equal(wikimediaLicense({ License: "pd" }).ok, false, "domaine public non vérifiable");
assert.equal(wikimediaLicense({ License: "cc0", Restrictions: "trademarked" }).ok, false);

const by4 = acceptLicense({ code: "by", version: "4.0" });
const by3 = acceptLicense({ code: "by", version: "3.0" });
assert.ok(by4.ok && by3.ok);
assert.equal(compareAtSource(by4, by4).ok, true);
assert.equal(compareAtSource(by4, by3).ok, false, "version différente à la source");
assert.equal(compareAtSource(by4, acceptLicense({ url: "http://creativecommons.org/licenses/by-nc/3.0/" })).ok, false);
assert.equal(compareAtSource(null, acceptLicense({ code: "cc0" })).ok, true);

assert.equal(plainText('Unknown author<span style="display: none;">Unknown author</span>'), "Unknown author");
assert.equal(plainText('<a href="x">Jane &amp; Co</a>'), "Jane & Co");

// ---------- Adresses audio : jamais d'accès interne ----------

for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.10", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1",
  "::1", "::", "fe80::1", "fd00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1"]) {
  assert.equal(isBlockedAddress(ip), true, ip);
}
for (const ip of ["8.8.8.8", "151.101.1.1", "2606:4700::1111"]) {
  assert.equal(isBlockedAddress(ip), false, ip);
}
assert.equal(isBlockedAddress("pas une ip"), true);

assert.equal(checkAudioUrl("https://prod-1.storage.jamendo.com/?trackid=1&format=mp31").hostname, "prod-1.storage.jamendo.com");
assert.equal(checkAudioUrl("https://upload.wikimedia.org/wikipedia/commons/e/e1/x.ogg").hostname, "upload.wikimedia.org");
for (const bad of [
  "http://ccmixter.org/content/a.mp3",
  "https://127.0.0.1/a.mp3",
  "https://[::1]/a.mp3",
  "https://user:pass@ccmixter.org/a.mp3",
  "https://ccmixter.org:8443/a.mp3",
  "https://evil.example/a.mp3",
  "https://ccmixter.org.evil.example/a.mp3",
  "file:///etc/passwd",
  "ftp://archive.org/a.mp3",
  "javascript:alert(1)",
  "; rm -rf /",
]) {
  assert.throws(() => checkAudioUrl(bad), UnsafeUrlError, bad);
}

console.log("verify.test: ok");
