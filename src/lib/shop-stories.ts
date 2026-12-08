"use client";

import { useCallback, useEffect, useState } from "react";

import { fetchJson } from "@/lib/fetch-json";
import type { ViewerStory } from "@/components/growth/story-viewer";

/** Story vendeur (72 h) renvoyée par /api/stories. */
export type ShopStory = {
  id: string;
  shopId: string;
  mediaUrl: string;
  caption: string | null;
  productId: string | null;
  createdAt: string;
  expiresAt: string;
};

export type ShopStoriesPayload = {
  shop: { id: string; name: string; slug: string; logoUrl: string | null };
  stories: ShopStory[];
  /** Vrai si l'utilisateur connecté peut publier sur cette boutique. */
  canPost: boolean;
};

/** Diffusé après publication / suppression : les anneaux se rafraîchissent. */
export const SHOP_STORIES_CHANGED = "ss:shop-stories-changed";

export function notifyShopStoriesChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SHOP_STORIES_CHANGED));
  }
}

async function errorOf(res: Response, data: { error?: string } | null, fallback: string) {
  return new Error(data?.error ?? (res.status === 401 ? "Connecte-toi d’abord" : fallback));
}

export async function fetchShopStories(shopId: string) {
  const { res, data } = await fetchJson<ShopStoriesPayload & { error?: string }>(
    `/api/stories?shopId=${encodeURIComponent(shopId)}`,
  );
  if (!res.ok || !data) throw await errorOf(res, data, "Stories indisponibles");
  return data;
}

export async function publishShopStories(input: {
  shopId: string;
  media: string[];
  caption?: string;
}) {
  const { res, data } = await fetchJson<{ stories?: ShopStory[]; error?: string }>(
    "/api/stories",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  if (!res.ok) throw await errorOf(res, data, "Story impossible");
  notifyShopStoriesChanged();
  return data?.stories ?? [];
}

export async function deleteShopStory(id: string) {
  const { res, data } = await fetchJson<{ ok?: boolean; error?: string }>(
    `/api/stories/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw await errorOf(res, data, "Suppression impossible");
  notifyShopStoriesChanged();
}

/** Stories actives d'une boutique (et droit de publier). `null` = rien à charger. */
export function useShopStories(shopId: string | null | undefined) {
  const [state, setState] = useState<{
    shopId: string | null;
    data: ShopStoriesPayload | null;
    error: Error | null;
  }>({ shopId: null, data: null, error: null });

  const load = useCallback(() => {
    if (!shopId) return Promise.resolve();
    return fetchShopStories(shopId).then(
      (data) => setState({ shopId, data, error: null }),
      (cause: unknown) =>
        setState({
          shopId,
          data: null,
          error: cause instanceof Error ? cause : new Error("Stories indisponibles"),
        }),
    );
  }, [shopId]);

  useEffect(() => {
    if (!shopId) return;
    let alive = true;
    fetchShopStories(shopId).then(
      (data) => {
        if (alive) setState({ shopId, data, error: null });
      },
      (cause: unknown) => {
        if (!alive) return;
        setState({
          shopId,
          data: null,
          error: cause instanceof Error ? cause : new Error("Stories indisponibles"),
        });
      },
    );
    return () => {
      alive = false;
    };
  }, [shopId]);

  const current = shopId && state.shopId === shopId ? state : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: Boolean(shopId) && !current,
    reload: load,
    /** Mise à jour locale (suppression optimiste). */
    setData: (next: ShopStoriesPayload | null) =>
      setState((prev) => ({ ...prev, data: next })),
  };
}

/** Ensemble des boutiques (parmi `shopIds`) qui ont une story active. */
export function useStoryShops(shopIds: string[]) {
  const ids = [...new Set(shopIds.filter(Boolean))].sort().slice(0, 60);
  const key = ids.join(",");
  const [result, setResult] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () => {
      void fetchJson<{ shopIds?: string[] }>(
        `/api/stories?shopIds=${encodeURIComponent(key)}`,
      )
        .then(({ res, data }) => {
          if (alive && res.ok) setResult(new Set(data?.shopIds ?? []));
        })
        .catch(() => undefined);
    };
    load();
    window.addEventListener(SHOP_STORIES_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(SHOP_STORIES_CHANGED, load);
    };
  }, [key]);

  return result;
}

/** Forme attendue par le lecteur plein écran (partagé avec les partenaires). */
export function toViewerStories(stories: ShopStory[]): ViewerStory[] {
  return stories.map((row) => ({
    id: row.id,
    title: row.caption ?? "",
    kind: "shop",
    objective: "",
    body: null,
    mediaUrl: row.mediaUrl,
    ctaUrl: null,
    productId: row.productId,
    category: null,
    createdAt: row.createdAt,
  }));
}
