"use client";

import { Heart, Play } from "lucide-react";
import Link from "next/link";

import { usePageBack } from "@/components/back-nav-context";
import { FeedLoadSentinel } from "@/components/feed-load-trigger";
import { PageLoader } from "@/components/page-loader";
import { isVideoUrl } from "@/lib/media";
import { usePaginatedList } from "@/lib/use-paginated-list";
import { useRequireSession } from "@/lib/use-require-session";
import { formatMoney } from "@/lib/utils";

type LikedProduct = {
  id: string;
  title: string;
  priceCents: number;
  currency?: string;
  images: string[];
  likesCount: number;
};

/** « J'aime » : les produits que l'utilisateur a aimés, les plus récents d'abord. */
export default function LikedProductsPage() {
  usePageBack({ fallbackHref: "/profile" });
  const { session } = useRequireSession();
  const liked = usePaginatedList<LikedProduct>({
    enabled: Boolean(session),
    cacheKey: `products:liked:${session?.user?.id ?? ""}`,
    deps: [session?.user?.id],
    buildUrl: (cursor) => {
      const params = new URLSearchParams({ liked: "1", limit: "30" });
      if (cursor) params.set("cursor", cursor);
      return `/api/products?${params}`;
    },
    extract: (json) => {
      const data = json as { products?: LikedProduct[]; nextCursor?: string | null };
      return { items: data.products ?? [], nextCursor: data.nextCursor ?? null };
    },
  });

  if (!session || (liked.loading && liked.items.length === 0)) {
    return <PageLoader />;
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-0.5 py-3">
      <h1 className="px-3 pb-3 font-heading text-xl font-bold">J’aime</h1>
      {liked.items.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-16 text-center">
          <Heart className="size-10 text-muted-foreground" />
          <p className="mt-3 font-semibold">Aucun article aimé</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Touche ♥ sur un article du fil pour le retrouver ici.
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-3 gap-0.5">
          {liked.items.map((product) => {
            const cover =
              product.images.find((url) => !isVideoUrl(url)) ?? product.images[0];
            const video = product.images.some((url) => isVideoUrl(url));
            return (
              <li key={product.id}>
                <Link
                  href={`/product/${product.id}`}
                  aria-label={product.title}
                  className="relative block aspect-[3/4] overflow-hidden bg-surface-2"
                >
                  {cover && !isVideoUrl(cover) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" loading="lazy" className="size-full object-cover" />
                  ) : cover ? (
                    <video
                      src={cover}
                      muted
                      playsInline
                      preload="metadata"
                      className="size-full object-cover"
                    />
                  ) : null}
                  {video ? (
                    <Play className="absolute top-1.5 right-1.5 size-4 fill-white text-white drop-shadow" />
                  ) : null}
                  <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-1.5 pt-6 pb-1.5 text-[11px] font-bold text-white">
                    {formatMoney(product.priceCents, product.currency)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {liked.hasMore ? (
        <FeedLoadSentinel
          onVisible={liked.loadMore}
          rootSelector=".app-main"
          resumeKey={`${liked.items.length}:${liked.loadingMore ? 1 : 0}`}
        />
      ) : null}
    </div>
  );
}
