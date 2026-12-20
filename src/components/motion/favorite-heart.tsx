"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Heart } from "lucide-react";
import { haptic } from "@/lib/motion";
import { cn } from "@/lib/utils";

const PARTICLE_COLORS = ["#ff3863", "#ff9f1c", "#ffd23f", "#00c853", "#ff3863", "#a855f7"];

/**
 * Cœur animé (port de `FavoriteButton` mobile) : contour → plein, pop
 * 1.28 puis ressort, anneau et 6 particules, seulement quand l'état passe
 * réellement à « aimé » (pas au premier rendu, pas au rollback).
 * L'état vient du parent (cache réel) : aucun état local de « like ».
 * `kind="favorite"` : signet « Favori » (garder l'article) au lieu du cœur.
 */
export function FavoriteHeart({
  kind = "like",
  liked,
  className,
  filledClassName = "fill-current",
}: {
  kind?: "like" | "favorite";
  liked: boolean;
  className?: string;
  filledClassName?: string;
}) {
  const Icon = kind === "favorite" ? Bookmark : Heart;
  const [burst, setBurst] = useState(0);
  const prev = useRef(liked);

  useEffect(() => {
    if (liked && !prev.current) {
      // Démarrée dans le prochain frame : pas de setState synchrone dans l'effet.
      const frame = requestAnimationFrame(() => setBurst((n) => n + 1));
      haptic("success");
      prev.current = liked;
      return () => cancelAnimationFrame(frame);
    }
    prev.current = liked;
  }, [liked]);

  return (
    <span className="relative inline-grid place-items-center">
      <Icon
        key={burst}
        className={cn(className, liked && filledClassName, burst > 0 && "ss-heart-pop")}
        aria-hidden
      />
      {burst > 0 && liked && (
        <span key={`fx-${burst}`} aria-hidden className="pointer-events-none absolute inset-[-40%]">
          <span className="ss-heart-ring" />
          {PARTICLE_COLORS.map((color, i) => (
            <span
              key={i}
              className="ss-heart-particle"
              style={
                {
                  background: color,
                  "--a": `${i * 60 + 30}deg`,
                  "--d": `${18 + (i % 2) * 6}px`,
                } as React.CSSProperties
              }
            />
          ))}
        </span>
      )}
    </span>
  );
}
