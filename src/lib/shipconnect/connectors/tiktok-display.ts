import { hasSocialLoginKeys } from "@/lib/shipconnect/flags";
import type { ExternalMediaItem, MediaConnector } from "@/lib/shipconnect/types";

const OPEN_API = "https://open.tiktokapis.com/v2";

/**
 * TikTok Display API — videos for an authorized Login Kit user.
 * Does NOT access TikTok Shop products.
 */
export const tiktokDisplayConnector: MediaConnector = {
  platform: "TIKTOK",
  isEnabled: () => hasSocialLoginKeys().tiktok,

  async listMedia(accessToken, opts = {}) {
    const url = new URL(`${OPEN_API}/video/list/`);
    const body: Record<string, unknown> = {
      max_count: 20,
    };
    if (opts.cursor) body.cursor = Number(opts.cursor) || opts.cursor;

    const res = await fetch(url.toString(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as {
      error?: { message?: string; code?: string };
      data?: {
        videos?: {
          id: string;
          title?: string;
          cover_image_url?: string;
          share_url?: string;
          duration?: number;
        }[];
        cursor?: number;
        has_more?: boolean;
      };
    };
    if (!res.ok || (data.error && data.error.code !== "ok")) {
      throw new Error(
        data.error?.message ?? `TikTok Display API error ${res.status}`,
      );
    }

    const items: ExternalMediaItem[] = (data.data?.videos ?? []).map((v) => ({
      externalId: v.id,
      title: v.title ?? null,
      thumbnailUrl: v.cover_image_url ?? null,
      embedUrl: v.share_url ?? null,
      durationMs:
        typeof v.duration === "number" ? Math.round(v.duration * 1000) : null,
    }));

    const nextCursor =
      data.data?.has_more && data.data.cursor != null
        ? String(data.data.cursor)
        : null;

    return { items, nextCursor };
  },
};
