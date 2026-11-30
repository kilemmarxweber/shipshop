import type { ExternalPlatform } from "@/generated/prisma/client";
import { hasSocialLoginKeys, shipConnectFlags } from "@/lib/shipconnect/flags";

export type PlatformCard = {
  platform: ExternalPlatform;
  kind: "LOGIN" | "COMMERCE";
  label: string;
  description: string;
  /** Provider id for Better Auth social sign-in when kind=LOGIN */
  authProvider?: "google" | "facebook" | "tiktok";
  configured: boolean;
  commerceEnabled: boolean;
};

export function platformCatalog(): PlatformCard[] {
  const login = hasSocialLoginKeys();
  const flags = shipConnectFlags();

  return [
    {
      platform: "GOOGLE",
      kind: "LOGIN",
      label: "Google",
      description: "Connexion et identité Google",
      authProvider: "google",
      configured: login.google,
      commerceEnabled: false,
    },
    {
      platform: "TIKTOK",
      kind: "LOGIN",
      label: "TikTok",
      description: "Login Kit et Display API (vidéos)",
      authProvider: "tiktok",
      configured: login.tiktok,
      commerceEnabled: false,
    },
    {
      platform: "TIKTOK_SHOP",
      kind: "COMMERCE",
      label: "TikTok Shop",
      description: "Import catalogue Seller Center",
      configured: Boolean(
        process.env.TIKTOK_SHOP_APP_KEY?.trim() &&
          process.env.TIKTOK_SHOP_APP_SECRET?.trim(),
      ),
      commerceEnabled: flags.tiktokShop,
    },
    {
      platform: "FACEBOOK",
      kind: "LOGIN",
      label: "Facebook",
      description: "Connexion Facebook Login",
      authProvider: "facebook",
      configured: login.facebook,
      commerceEnabled: false,
    },
    {
      platform: "FACEBOOK_BUSINESS",
      kind: "COMMERCE",
      label: "Facebook Business",
      description: "Pages, Business Manager et catalogues",
      configured: login.facebook,
      commerceEnabled: flags.metaCatalog,
    },
    {
      platform: "INSTAGRAM_BUSINESS",
      kind: "COMMERCE",
      label: "Instagram Business",
      description: "Médias professionnels Instagram",
      configured: login.facebook,
      commerceEnabled: flags.instagramBusiness,
    },
    {
      platform: "GOOGLE_MERCHANT",
      kind: "COMMERCE",
      label: "Google Merchant",
      description: "Catalogue Merchant Center (distinct du login)",
      configured: Boolean(
        process.env.GOOGLE_MERCHANT_CLIENT_ID?.trim() &&
          process.env.GOOGLE_MERCHANT_CLIENT_SECRET?.trim(),
      ),
      commerceEnabled: flags.googleMerchant,
    },
  ];
}
