import { cn } from "@/lib/utils";
import { Loader2, type LucideIcon } from "lucide-react";
import Link from "next/link";

const VARIANTS = {
  orange: "bg-primary text-primary-foreground hover:opacity-90",
  green: "bg-trust text-trust-foreground hover:opacity-90",
  ghost:
    "border border-[rgba(127,127,140,0.22)] bg-card text-foreground hover:bg-muted",
  danger: "bg-destructive text-white hover:opacity-90",
} as const;

/** Grand bouton d'action, comme dans l'app. Le texte passe à la ligne. */
export function ShipButton({
  label,
  icon: Icon,
  variant = "orange",
  busy = false,
  disabled = false,
  href,
  onClick,
  type = "button",
  className,
}: {
  label: string;
  icon?: LucideIcon;
  variant?: keyof typeof VARIANTS;
  busy?: boolean;
  disabled?: boolean;
  href?: string;
  onClick?: () => void;
  type?: "button" | "submit";
  className?: string;
}) {
  const classes = cn(
    "ss-press flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] px-4 py-2.5 text-center text-[15px] leading-tight font-extrabold no-underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50",
    VARIANTS[variant],
    className,
  );
  const body = (
    <>
      {busy ? (
        <Loader2 aria-hidden className="size-[18px] shrink-0 animate-spin" />
      ) : Icon ? (
        <Icon aria-hidden className="size-[18px] shrink-0" />
      ) : null}
      {label}
    </>
  );
  if (href) {
    return (
      <Link href={href} onClick={onClick} className={classes}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={classes}
    >
      {body}
    </button>
  );
}
