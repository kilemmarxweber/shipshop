import { shipConnectFlags } from "@/lib/shipconnect/flags";
import type { ExternalMediaItem, MediaConnector } from "@/lib/shipconnect/types";

const GRAPH = "https://graph.facebook.com/v21.0";

/**
 * Instagram Business media via Meta Graph.
 * Gated by SHIPCONNECT_INSTAGRAM_BUSINESS_ENABLED.
 */
export const instagramBusinessConnector: MediaConnector = {
  platform: "INSTAGRAM_BUSINESS",
  isEnabled: () => shipConnectFlags().instagramBusiness,

  async listMedia(accessToken, opts = {}) {
    // Resolve IG business account from pages, then list media.
    const pagesRes = await fetch(
      `${GRAPH}/me/accounts?fields=id,name,instagram_business_account&access_token=${encodeURIComponent(accessToken)}`,
    );
    const pages = (await pagesRes.json()) as {
      data?: {
        id: string;
        instagram_business_account?: { id: string };
      }[];
      error?: { message?: string };
    };
    if (!pagesRes.ok || pages.error) {
      throw new Error(pages.error?.message ?? "Impossible de lister les Pages");
    }

    const igId = pages.data?.find((p) => p.instagram_business_account)?.
      instagram_business_account?.id;
    if (!igId) {
      return { items: [], nextCursor: null };
    }

    const url = new URL(`${GRAPH}/${igId}/media`);
    url.searchParams.set(
      "fields",
      "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp",
    );
    url.searchParams.set("limit", "25");
    url.searchParams.set("access_token", accessToken);
    if (opts.cursor) url.searchParams.set("after", opts.cursor);

    const res = await fetch(url.toString());
    const data = (await res.json()) as {
      data?: {
        id: string;
        caption?: string;
        media_url?: string;
        thumbnail_url?: string;
        permalink?: string;
      }[];
      paging?: { cursors?: { after?: string }; next?: string };
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Instagram API error ${res.status}`);
    }

    const items: ExternalMediaItem[] = (data.data ?? []).map((m) => ({
      externalId: m.id,
      title: m.caption?.slice(0, 120) ?? null,
      thumbnailUrl: m.thumbnail_url ?? m.media_url ?? null,
      embedUrl: m.permalink ?? null,
      durationMs: null,
    }));

    return {
      items,
      nextCursor: data.paging?.next ? (data.paging.cursors?.after ?? null) : null,
    };
  },
};
