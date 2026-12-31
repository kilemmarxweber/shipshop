"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { toast } from "sonner";

import { StoryViewer } from "@/components/growth/story-viewer";
import { askConfirm } from "@/lib/confirm";
import {
  deleteShopStory,
  toViewerStories,
  useShopStories,
} from "@/lib/shop-stories";

/**
 * Stories d'une seule boutique, lancées depuis l'avatar du mur ou depuis
 * « Ma story » (port de `ShopStoryViewer` mobile).
 */
export function ShopStoryViewer({
  shopId,
  fallbackName,
  fallbackLogoUrl,
  onClose,
}: {
  /** null = fermé. */
  shopId: string | null;
  fallbackName?: string;
  fallbackLogoUrl?: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const query = useShopStories(shopId);
  const data = shopId ? query.data : null;
  const stories = useMemo(
    () => toViewerStories(data?.stories ?? []),
    [data?.stories],
  );

  // Rien à montrer une fois chargé : on referme sans écran noir.
  useEffect(() => {
    if (!shopId || query.loading) return;
    if (query.error) {
      toast.error("Stories indisponibles");
      onClose();
    } else if (data && stories.length === 0) {
      onClose();
    }
  }, [data, onClose, query.error, query.loading, shopId, stories.length]);

  async function remove(storyId: string) {
    if (!data) return;
    if (!(await askConfirm({ title: "Retirer cette story ?", confirmLabel: "Retirer" }))) return;
    const before = data;
    query.setData({
      ...data,
      stories: data.stories.filter((row) => row.id !== storyId),
    });
    try {
      await deleteShopStory(storyId);
      toast.success("Story retirée");
    } catch (cause) {
      query.setData(before);
      toast.error(cause instanceof Error ? cause.message : "Suppression impossible");
    }
  }

  const open = Boolean(shopId) && stories.length > 0;
  const canManage = Boolean(data?.canPost);

  return (
    <StoryViewer
      stories={stories}
      startIndex={open ? 0 : null}
      onClose={onClose}
      author={{
        name: data?.shop.name ?? fallbackName ?? "Business",
        logoUrl: data?.shop.logoUrl ?? fallbackLogoUrl,
        canManage,
        onDelete: canManage ? (id) => void remove(id) : undefined,
        onAdd: canManage
          ? () => {
              onClose();
              router.push(`/publish?shopId=${encodeURIComponent(shopId!)}`);
            }
          : undefined,
      }}
    />
  );
}
