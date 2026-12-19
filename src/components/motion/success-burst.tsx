"use client";

import { haptic } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { useEffect, type CSSProperties, type ReactNode } from "react";

/** Départ des confettis : juste à l'intérieur du bord du badge (108 px). */
const START = 44;
const COLORS = [
  "bg-[#00C853]",
  "bg-[#FF6600]",
  "bg-[#FFC83D]",
  // Blanc invisible sur fond clair : vert pâle à la place.
  "bg-[#7EE2A8] dark:bg-white",
  "bg-[#00A84F] dark:bg-[#7EE2A8]",
];

/**
 * Confettis tirés une fois pour toutes (graine fixe, la même que l'app) : le
 * rendu est identique côté serveur et côté navigateur.
 */
const PIECES = (() => {
  let seed = 11;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const count = 46;
  const px = (value: number) => `${value.toFixed(1)}px`;
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2 + rand() * 0.6;
    const reach = START + 110 + rand() * 140;
    const width = px(6 + rand() * 7);
    const height = px(5 + rand() * 10);
    const spin = `${((rand() - 0.5) * 900).toFixed(0)}deg`;
    const fall = px(30 + rand() * 90);
    return {
      color: COLORS[index % COLORS.length],
      style: {
        width,
        height,
        "--x0": px(Math.cos(angle) * START),
        "--y0": px(Math.sin(angle) * START),
        "--x1": px(Math.cos(angle) * reach),
        "--y1": px(Math.sin(angle) * reach),
        "--spin": spin,
        "--fall": fall,
      } as CSSProperties,
    };
  });
})();

/**
 * Réussite : badge vert qui rebondit, onde et confettis. Joué une fois au
 * montage (compte créé, colis remis…). Animations réduites : badge seul.
 */
export function SuccessBurst() {
  useEffect(() => haptic("success"), []);
  return (
    <div aria-hidden className="relative mb-1.5 grid size-[200px] shrink-0 place-items-center">
      <span className="absolute size-[152px] rounded-full border-[1.5px] border-[#00C853]/20" />
      <span className="ss-burst-ring absolute size-[108px] rounded-full border-2 border-[#00C853]" />
      <span className="ss-burst-badge grid size-[108px] place-items-center rounded-full bg-[#00C853] text-white shadow-[0_8px_18px_rgba(0,200,83,0.35)]">
        <Check className="size-[58px]" strokeWidth={3.2} />
      </span>
      <span className="pointer-events-none absolute top-1/2 left-1/2">
        {PIECES.map((piece, index) => (
          <span
            key={index}
            className={cn("ss-burst-piece absolute rounded-[2px]", piece.color)}
            style={piece.style}
          />
        ))}
      </span>
    </div>
  );
}

/** Contenu qui apparaît après l'effet : fondu et légère montée. */
export function Reveal({
  delay,
  className,
  children,
}: {
  /** Millisecondes après le montage. */
  delay: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("ss-reveal", className)} style={{ animationDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}
