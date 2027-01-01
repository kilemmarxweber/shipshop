/** Dessins du studio et du direct : le sac en pagne et le cadeau, comme l'application. */

const INK = "#1A0D03";
const CREAM = "#FFF1DF";
const GREEN = "#00C853";
const ORANGE = "#FF6B00";

const RINGS = [78, 110, 142].flatMap((x) => [82, 118].map((y) => [x, y] as const));
const DOTS = [
  [94, 64], [126, 64],
  [94, 100], [126, 100],
  [63, 100], [157, 100],
  [94, 134], [126, 134],
] as const;

/** Le sac ; `waves` : les ondes du direct de chaque côté. */
export function BagArt({ className, waves }: { className?: string; waves?: boolean }) {
  return (
    <svg viewBox="-10 0 240 156" className={className} aria-hidden>
      <path d="M82 48 C82 2 138 2 138 48" stroke={INK} strokeWidth={7} fill="none" />
      <path d="M62 46 H158 L170 146 H50 Z" fill={CREAM} />
      <path d="M62 46 H158 L159.4 58 H60.6 Z" fill={INK} />
      {DOTS.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={3.5} fill={ORANGE} />
      ))}
      {RINGS.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <circle cx={x} cy={y} r={12} stroke={GREEN} strokeWidth={6} fill={CREAM} />
          <circle cx={x} cy={y} r={5} fill={INK} />
        </g>
      ))}
      {waves ? (
        <path
          d="M36 46 Q16 90 36 134 M18 28 Q-16 90 18 150 M184 46 Q204 90 184 134 M202 28 Q236 90 202 150"
          stroke={INK}
          strokeWidth={7}
          strokeLinecap="round"
          fill="none"
        />
      ) : null}
    </svg>
  );
}

export function GiftArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <rect x={6} y={22} width={36} height={23} rx={3} fill={GREEN} />
      <rect x={4} y={15} width={40} height={9} rx={3} fill={GREEN} />
      <rect x={21} y={15} width={6} height={30} fill={ORANGE} />
      <path d="M24 15 C15 1 5 13 24 15 Z M24 15 C33 1 43 13 24 15 Z" fill="#FFD0A6" />
    </svg>
  );
}
