/**
 * Flèche « Partager » du mur, la même que l'app (Ionicons « arrow-redo-outline »,
 * licence MIT) : une flèche creuse, pas le trait de lucide.
 */
export function ShareArrowIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true" focusable="false">
      <path
        d="M448 256L272 88v96C103.57 184 64 304.77 64 424c48.61-62.24 91.6-96 208-96v96z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth={32}
      />
    </svg>
  );
}
