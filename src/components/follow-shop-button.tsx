"use client";

import { useRouter } from "next/navigation";
import { Plus, Send } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/components/i18n-provider";
import { fetchJson } from "@/lib/fetch-json";
import { compactCount } from "@/lib/growth/challenge-look";
import { usePartnerAccount } from "@/lib/use-work-account";
import { cn } from "@/lib/utils";

type Props = {
  slug: string;
  followedByMe: boolean;
  isOwnShop?: boolean;
  compact?: boolean;
  icon?: boolean;
  /** Avatar (rail) — badge + / send collé comme sur Android. */
  avatar?: React.ReactNode;
  count?: number;
  className?: string;
  onChange?: (followed: boolean, followersCount?: number) => void;
  /** When already following, open conversation instead of unfollow (mobile parity). */
  onMessage?: () => void;
};

export function FollowShopButton({
  slug,
  followedByMe,
  isOwnShop = false,
  compact = false,
  icon = false,
  avatar,
  count = 0,
  className,
  onChange,
  onMessage,
}: Props) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const { data: session } = authClient.useSession();
  const partner = usePartnerAccount();

  // Partenaire de livraison : il regarde les boutiques, il ne s'abonne pas.
  if (isOwnShop || partner) {
    if (icon && avatar) {
      return (
        <div
          className={cn("relative mb-0.5 flex flex-col items-center", className)}
          data-feed-shop-rail=""
        >
          <div className="relative">{avatar}</div>
          <span className="mt-1 text-[11px] font-bold leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
            {compactCount(Math.max(0, count), locale)}
          </span>
        </div>
      );
    }
    return null;
  }

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!session) {
      router.push("/auth/login");
      return;
    }
    if (followedByMe && onMessage) {
      onMessage();
      return;
    }
    const method = followedByMe ? "DELETE" : "POST";
    onChange?.(!followedByMe);
    const { res, data } = await fetchJson<{
      followedByMe?: boolean;
      followersCount?: number;
      error?: string;
    }>(`/api/shops/${slug}/follow`, { method });
    if (!res.ok) {
      onChange?.(followedByMe, count);
      toast.error(data?.error ?? t("follow.failed"));
      return;
    }
    onChange?.(Boolean(data?.followedByMe), data?.followersCount);
  }

  if (icon) {
    const Icon = followedByMe ? Send : Plus;
    const badge = (
      <button
        type="button"
        onClick={toggle}
        className={cn(
          "grid place-items-center rounded-full border-2 border-white text-white transition hover:scale-105 active:scale-95",
          avatar
            ? "absolute bottom-0 left-1/2 z-[2] size-[22px] -translate-x-1/2"
            : "size-10 sm:size-12",
          // Couleurs de l'app : orange pour suivre, vert pour écrire.
          followedByMe ? "bg-[#00855A]" : "bg-[#FF6600]",
        )}
        aria-label={
          followedByMe
            ? onMessage
              ? t("feed.messageSeller")
              : t("follow.following")
            : t("follow.follow")
        }
      >
        <Icon
          className={
            avatar ? (followedByMe ? "size-2.5" : "size-3.5") : "size-5"
          }
          strokeWidth={2.6}
        />
      </button>
    );

    if (avatar) {
      return (
        <div
          className={cn("relative mb-0.5 flex flex-col items-center", className)}
          data-feed-shop-rail=""
        >
          <div className="relative pb-3.5">
            {avatar}
            {badge}
          </div>
          {/* Comme l'app : le badge seul sous l'avatar, le nombre d'abonnés reste lu à voix haute. */}
          <span className="sr-only">
            {compactCount(Math.max(0, count), locale)}{" "}
            {t(count > 1 ? "shopExtra.followerOther" : "shopExtra.followerOne")}
          </span>
        </div>
      );
    }

    return (
      <div className={cn("grid cursor-pointer place-items-center", className)}>
        {badge}
        <span className="mt-0.5 text-[11px] font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
          {compactCount(Math.max(0, count), locale)}
        </span>
      </div>
    );
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggle}
        className={cn(
          "shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold backdrop-blur transition",
          followedByMe
            ? "border border-white/25 bg-white/15 text-white"
            : "bg-primary text-white",
          className,
        )}
      >
        {followedByMe ? t("follow.following") : t("follow.follow")}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className={cn(
        "inline-flex h-9 items-center rounded-full px-3.5 text-xs font-bold transition",
        followedByMe
          ? "border border-border bg-muted/50 text-foreground"
          : "bg-primary text-primary-foreground",
        className,
      )}
    >
      {followedByMe ? t("follow.subscribed") : t("follow.subscribe")}
    </button>
  );
}
