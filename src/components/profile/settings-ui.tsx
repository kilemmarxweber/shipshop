import { cn } from "@/lib/utils";
import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** Écran de paramètres : grand titre, puis sections espacées. */
export function SettingsPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="tablet-grow mx-auto flex w-full max-w-2xl flex-col gap-[18px] px-4 pt-3.5 pb-8">
      <h1 className="px-3 pb-1 font-heading text-[28px] leading-[34px] font-extrabold tracking-tight text-balance">
        {title}
      </h1>
      {children}
    </div>
  );
}

export function SettingsCard({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("overflow-hidden rounded-[14px] bg-card", className)}>
      {children}
    </div>
  );
}

/** Section : petit titre gris + carte de lignes. */
export function SettingsSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="ml-3 text-sm font-semibold text-muted-foreground">
        {title}
      </h2>
      <SettingsCard>{children}</SettingsCard>
      {note ? (
        <p className="px-3 text-[13px] leading-[18px] text-muted-foreground">
          {note}
        </p>
      ) : null}
    </section>
  );
}

/** Ligne : icône, libellé, valeur optionnelle, chevron. Lien ou bouton. */
export function SettingsRow({
  icon: Icon,
  label,
  hint,
  value,
  href,
  onClick,
  destructive,
  accent,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  value?: string;
  href?: string;
  onClick?: () => void;
  destructive?: boolean;
  /** Icône orange : point à traiter. */
  accent?: boolean;
}) {
  const interactive = Boolean(href || onClick);
  const className = cn(
    "flex min-h-[58px] w-full items-center gap-3.5 px-4 py-2 text-left no-underline outline-none",
    interactive &&
      "cursor-pointer transition-colors hover:bg-[rgba(127,127,140,0.10)] focus-visible:bg-[rgba(127,127,140,0.16)] active:bg-[rgba(127,127,140,0.18)]",
    destructive ? "text-live" : "text-foreground",
  );
  const body = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-5 shrink-0",
          accent ? "text-primary" : !destructive && "text-muted-foreground",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-snug font-bold">{label}</span>
        {hint ? (
          <span className="block text-[13px] leading-[18px] text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </span>
      {value ? (
        <span className="max-w-[45%] shrink-0 truncate text-[13px] font-semibold text-muted-foreground tabular-nums">
          {value}
        </span>
      ) : null}
      {interactive && !destructive ? (
        <ChevronRight
          aria-hidden
          className="size-[18px] shrink-0 text-muted-foreground"
        />
      ) : null}
    </>
  );
  if (href)
    return (
      <Link href={href} className={className}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={className}>
        {body}
      </button>
    );
  return <div className={className}>{body}</div>;
}

/** Avatar rond : photo, sinon dégradé orange → vert et initiale. */
export function ProfileAvatar({
  name,
  image,
  className,
}: {
  name: string;
  image: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#FF6600] to-[#00C853] font-extrabold text-white",
        className,
      )}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="size-full object-cover" />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
