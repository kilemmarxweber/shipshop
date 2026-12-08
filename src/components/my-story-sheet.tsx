"use client";

import { ChevronRight, Loader2, Lock, PlayCircle, PlusCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ShopStoryViewer } from "@/components/shop-story-viewer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { publishShopStories, useShopStories } from "@/lib/shop-stories";
import { cn } from "@/lib/utils";

/**
 * « Ma story » : voir les stories actives de la boutique et, si le vendeur y
 * est autorisé, publier les médias sélectionnés en story (72 h).
 * Port de `MyStorySheet` mobile.
 */
export function MyStorySheet({
  open,
  onClose,
  shopId,
  shopName,
  shopLogoUrl,
  media,
  mediaBusy,
}: {
  open: boolean;
  onClose: () => void;
  shopId: string;
  shopName?: string;
  shopLogoUrl?: string | null;
  /** Médias déjà uploadés dans le studio. */
  media: string[];
  mediaBusy: boolean;
}) {
  const stories = useShopStories(open ? shopId : null);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(false);
  const count = stories.data?.stories.length ?? 0;
  const canPost = Boolean(stories.data?.canPost);
  // Seuls les médias déjà envoyés au serveur (pas les blobs locaux).
  const uploaded = media.filter(
    (url) => /^https?:\/\//i.test(url) || url.startsWith("/"),
  );

  async function publish() {
    if (busy || !uploaded.length) return;
    setBusy(true);
    try {
      await publishShopStories({ shopId, media: uploaded });
      await stories.reload();
      toast.success(
        uploaded.length > 1
          ? `${uploaded.length} stories publiées (72 h)`
          : "Story publiée (72 h)",
      );
      setViewing(true);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Story impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet
        open={open && !viewing}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <SheetContent
          side="bottom"
          className="mx-auto !max-w-[34rem] gap-0 rounded-t-3xl bg-surface p-0"
        >
          <SheetHeader className="px-4 pt-4 pb-2">
            <SheetTitle>Ma story</SheetTitle>
            <SheetDescription>
              {shopName ? `${shopName} · ` : ""}visible 72 h, au toucher de ton
              avatar sur le mur
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-2.5 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {stories.loading ? (
              <div className="grid place-items-center py-6">
                <Loader2 className="size-6 animate-spin text-primary" />
              </div>
            ) : (
              <>
                <Row
                  icon={<PlayCircle className="size-[22px]" />}
                  title={count ? `Voir ma story (${count})` : "Aucune story active"}
                  subtitle={
                    count ? "Comme tes clients la voient" : "Publie un média pour démarrer"
                  }
                  disabled={!count}
                  onClick={() => setViewing(true)}
                />
                {canPost ? (
                  <Row
                    icon={<PlusCircle className="size-[22px]" />}
                    title={
                      uploaded.length
                        ? `Publier en story (${uploaded.length} média${uploaded.length > 1 ? "s" : ""})`
                        : "Ajoute d’abord une photo ou vidéo"
                    }
                    subtitle="Les médias sélectionnés dans le studio"
                    disabled={!uploaded.length || mediaBusy || busy}
                    busy={busy || mediaBusy}
                    onClick={() => void publish()}
                  />
                ) : stories.data ? (
                  <p className="flex items-center gap-2 rounded-2xl bg-surface-2 px-3.5 py-3 text-sm text-muted-foreground">
                    <Lock className="size-4 shrink-0" />
                    Seul le vendeur de cette boutique peut publier des stories.
                  </p>
                ) : stories.error ? (
                  <p className="rounded-2xl bg-surface-2 px-3.5 py-3 text-sm text-muted-foreground">
                    {stories.error.message}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <ShopStoryViewer
        shopId={open && viewing ? shopId : null}
        fallbackName={shopName}
        fallbackLogoUrl={shopLogoUrl}
        onClose={() => {
          setViewing(false);
          onClose();
        }}
      />
    </>
  );
}

function Row({
  icon,
  title,
  subtitle,
  disabled,
  busy,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border border-border bg-surface-2/60 px-3.5 py-3 text-left transition hover:border-primary/40 active:scale-[0.99]",
        disabled && "cursor-not-allowed opacity-45",
      )}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
        {busy ? <Loader2 className="size-5 animate-spin" /> : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{title}</span>
        <span className="block truncate text-[12px] text-muted-foreground">{subtitle}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </button>
  );
}
