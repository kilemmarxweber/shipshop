import { instagramBusinessConnector } from "@/lib/shipconnect/connectors/instagram";
import { metaCatalogConnector } from "@/lib/shipconnect/connectors/meta-catalog";
import { tiktokDisplayConnector } from "@/lib/shipconnect/connectors/tiktok-display";
import { tiktokShopConnector } from "@/lib/shipconnect/connectors/tiktok-shop";
import type {
  CommerceConnector,
  MediaConnector,
} from "@/lib/shipconnect/types";
import type { ExternalPlatform } from "@/generated/prisma/client";

const commerce: CommerceConnector[] = [
  metaCatalogConnector,
  tiktokShopConnector,
];

const media: MediaConnector[] = [
  tiktokDisplayConnector,
  instagramBusinessConnector,
];

export function getCommerceConnector(
  platform: ExternalPlatform,
): CommerceConnector | null {
  return commerce.find((c) => c.platform === platform) ?? null;
}

export function getMediaConnector(
  platform: ExternalPlatform,
): MediaConnector | null {
  return media.find((c) => c.platform === platform) ?? null;
}

export { commerce, media };
