import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    applyTikTokPkceToAuthorizeUrl,
    isTikTokAuthorizeUrl,
    tiktokCodeChallenge,
    tiktokRedirectNeedsPkce,
} from "./tiktok-pkce.ts";

const verifier = "a".repeat(64);
const expected = createHash("sha256").update(verifier, "utf8").digest("hex");

assert.equal(tiktokCodeChallenge(verifier), expected);
assert.equal(tiktokCodeChallenge(verifier).length, 64);
assert.ok(!/[+/]/.test(tiktokCodeChallenge(verifier)), "hex only");

assert.equal(
  tiktokRedirectNeedsPkce("http://localhost:3000/api/auth/callback/tiktok"),
  true,
);
assert.equal(tiktokRedirectNeedsPkce("http://127.0.0.1:3011/cb"), true);
assert.equal(
  tiktokRedirectNeedsPkce(
    "https://shipshop.klambocore.com/api/auth/callback/tiktok",
  ),
  false,
);

assert.equal(
  isTikTokAuthorizeUrl(
    "https://www.tiktok.com/v2/auth/authorize?client_key=x&response_type=code",
  ),
  true,
);
assert.equal(
  isTikTokAuthorizeUrl("https://accounts.google.com/o/oauth2"),
  false,
);

const localAuth =
  "https://www.tiktok.com/v2/auth/authorize?scope=user.info.profile&response_type=code&client_key=awoia9k76oitqqux&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Ftiktok&state=abc";
const withPkce = applyTikTokPkceToAuthorizeUrl(localAuth, verifier);
const params = new URL(withPkce).searchParams;
assert.equal(params.get("code_challenge"), expected);
assert.equal(params.get("code_challenge_method"), "S256");

const httpsAuth =
  "https://www.tiktok.com/v2/auth/authorize?scope=user.info.profile&response_type=code&client_key=x&redirect_uri=https%3A%2F%2Fshipshop.klambocore.com%2Fapi%2Fauth%2Fcallback%2Ftiktok&state=abc";
assert.equal(applyTikTokPkceToAuthorizeUrl(httpsAuth, verifier), httpsAuth);

console.log("tiktok-pkce.test.ts: ok");
