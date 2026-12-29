"use client";

import { cn } from "@/lib/utils";

export const FOX_EMOJI_SRC = "/fox-emoji.jpg";

type Motion = "sad" | "idle";

type Props = {
  className?: string;
  motion?: Motion;
  alt?: string;
};

const MOTION_CLASS: Record<Motion, string> = {
  sad: "fox-emoji-sad",
  idle: "",
};

/** Petit mascotte-renard (bouton central et page d'erreur). */
export function FoxEmoji({
  className,
  motion = "idle",
  alt = "Kwetu Shop",
}: Props) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-visible",
        motion === "sad" && "fox-emoji-sad-wrap",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={FOX_EMOJI_SRC}
        alt={alt}
        width={40}
        height={40}
        draggable={false}
        className={cn(
          "size-full rounded-full object-cover",
          MOTION_CLASS[motion],
        )}
      />
    </span>
  );
}
