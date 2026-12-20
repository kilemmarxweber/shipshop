/** Briques visuelles de la gestion des utilisateurs et de l'espace partenaire. */
import { ProfileAvatar } from "@/components/profile/settings-ui";
import { cn } from "@/lib/utils";
import {
  ChevronRight,
  CloudOff,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

const TONES = {
  green: "bg-trust/14 text-trust",
  orange: "bg-primary/14 text-primary",
  red: "bg-destructive/12 text-destructive",
  blue: "bg-blue-500/14 text-blue-600 dark:text-blue-400",
  grey: "bg-[rgba(127,127,140,0.16)] text-muted-foreground",
  violet: "bg-violet-500/14 text-violet-600 dark:text-violet-400",
} as const;
export type Tone = keyof typeof TONES;

const HAIRLINE = "border border-[rgba(127,127,140,0.22)]";
const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Colonne de page : titre, sous-titre, contenu. */
export function PeoplePage({
  title,
  subtitle,
  children,
}: {
  title?: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-1.5 pb-10">
      {title ? (
        <div>
          <h1 className="font-heading text-[26px] leading-8 font-extrabold text-balance">{title}</h1>
          {subtitle ? (
            <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function Badge({ label, tone, icon: Icon }: { label: string; tone: Tone; icon?: LucideIcon }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-bold",
        TONES[tone],
      )}
    >
      {Icon ? <Icon aria-hidden className="size-3 shrink-0" /> : null}
      <span className="min-w-0 break-words">{label}</span>
    </span>
  );
}

export function Card({
  children,
  href,
  className,
}: {
  children: ReactNode;
  href?: string;
  className?: string;
}) {
  const base = cn("flex flex-col gap-3 rounded-2xl bg-card p-3.5", HAIRLINE, className);
  if (!href) return <div className={base}>{children}</div>;
  return (
    <Link
      href={href}
      className={cn(base, FOCUS, "no-underline transition-colors hover:border-primary/50")}
    >
      {children}
    </Link>
  );
}

/** Carte cliquable en ligne : contenu à gauche, chevron à droite. */
export function RowCard({ href, children }: { href?: string; children: ReactNode }) {
  return (
    <Card href={href} className="flex-row items-center">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">{children}</div>
      {href ? (
        <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
      ) : null}
    </Card>
  );
}

export function SectionTitle({ label }: { label: string }) {
  return (
    <h2 className="mt-1.5 text-[13px] leading-[18px] font-extrabold text-muted-foreground">
      {label}
    </h2>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-[17px] text-muted-foreground">{children}</p>;
}

/** Ligne libellé / valeur ; la valeur passe à la ligne si elle est longue. */
export function InfoRow({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null | undefined;
  href?: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon aria-hidden className="mt-0.5 size-[17px] shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] leading-[15px] text-muted-foreground">{label}</p>
        {href && value ? (
          <a
            href={href}
            className={cn("rounded text-sm leading-[19px] font-bold break-words text-primary", FOCUS)}
          >
            {value}
          </a>
        ) : (
          <p className="text-sm leading-[19px] font-bold break-words">{value || "—"}</p>
        )}
      </div>
    </div>
  );
}

export function ContactRows({ phone, email }: { phone: string | null; email: string | null }) {
  return (
    <>
      <InfoRow icon={Phone} label="Téléphone" value={phone} href={`tel:${phone}`} />
      <InfoRow icon={Mail} label="E-mail" value={email} href={`mailto:${email}`} />
    </>
  );
}

const STAT_TONE = {
  green: "text-trust",
  orange: "text-primary",
  red: "text-destructive",
} as const;

/** Grille de chiffres, chaque case avec son libellé complet. */
export function StatGrid({
  items,
}: {
  items: { label: string; value: string | number; tone?: keyof typeof STAT_TONE }[];
}) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className={cn("flex min-w-0 flex-col-reverse justify-end rounded-xl bg-background p-2.5", HAIRLINE)}
        >
          <dt className="text-[11px] leading-[15px] text-muted-foreground">{item.label}</dt>
          <dd
            className={cn(
              "text-lg leading-6 font-extrabold break-words tabular-nums",
              item.tone && STAT_TONE[item.tone],
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
  wrap = false,
}: {
  /** Nom du groupe pour les lecteurs d'écran. */
  label: string;
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  wrap?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex gap-2",
        wrap
          ? "flex-wrap"
          : // Une ligne qui défile au doigt ; à la souris, tout est visible.
            "-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden",
      )}
    >
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={cn(
            "min-h-9 shrink-0 cursor-pointer rounded-full px-3.5 text-[13px] font-bold",
            FOCUS,
            option.key === value
              ? "bg-primary text-primary-foreground"
              : "bg-[rgba(127,127,140,0.14)] text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Photo ronde (personne) ou carrée (société), sinon l'initiale. */
function Face({
  name,
  image,
  square,
  className,
}: {
  name: string;
  image: string | null;
  square?: boolean;
  className: string;
}) {
  return (
    <ProfileAvatar
      name={name || "?"}
      image={image}
      className={cn(className, square && "rounded-xl from-blue-500 to-blue-600")}
    />
  );
}

/** Ligne de liste : photo, nom, sous-titre, badges, chevron. */
export function PersonRow({
  name,
  image,
  subtitle,
  meta,
  badges,
  href,
  square,
}: {
  name: string;
  image: string | null;
  subtitle?: string | null;
  meta?: string | null;
  badges?: ReactNode;
  href: string;
  square?: boolean;
}) {
  return (
    <Card href={href} className="flex-row items-center">
      <Face name={name} image={image} square={square} className="size-11 text-lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-[15px] leading-5 font-extrabold break-words">{name}</p>
        {subtitle ? (
          <p className="text-[13px] leading-[18px] break-words text-muted-foreground">{subtitle}</p>
        ) : null}
        {badges ? <div className="flex flex-wrap gap-1.5">{badges}</div> : null}
        {meta ? <p className="text-[11px] leading-4 text-muted-foreground">{meta}</p> : null}
      </div>
      <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
    </Card>
  );
}

/** En-tête de fiche : photo, nom, ligne d'appoint, badges. */
export function Hero({
  name,
  image,
  line,
  badges,
  square,
}: {
  name: string;
  image: string | null;
  line: string;
  badges?: ReactNode;
  square?: boolean;
}) {
  return (
    <div className="flex items-center gap-3.5">
      <Face name={name} image={image} square={square} className="size-16 text-2xl" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="font-heading text-[22px] leading-7 font-extrabold break-words">{name}</h1>
        <p className="text-[13px] leading-[18px] text-muted-foreground">{line}</p>
        {badges ? <div className="flex flex-wrap gap-1.5">{badges}</div> : null}
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <div role="status" aria-label="Chargement" className="flex justify-center py-12">
      <Loader2 className="size-6 animate-spin text-primary" />
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Icon aria-hidden className="size-8 text-muted-foreground" />
      <p className="text-base font-extrabold">{title}</p>
      {body ? (
        <p className="max-w-sm text-[13px] leading-[19px] text-balance text-muted-foreground">{body}</p>
      ) : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <CloudOff aria-hidden className="size-8 text-destructive" />
      <p className="text-base font-extrabold">Chargement impossible</p>
      <p className="max-w-sm text-[13px] leading-[19px] text-balance text-muted-foreground">
        {message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className={cn(
          "mt-1 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-card px-4 text-sm font-extrabold text-primary hover:bg-muted",
          HAIRLINE,
          FOCUS,
        )}
      >
        <RefreshCw aria-hidden className="size-4" />
        Réessayer
      </button>
    </div>
  );
}

/** Bouton d'action pleine largeur ; `href` : lien vers une page. */
export function ActionButton({
  label,
  icon: Icon,
  tone = "orange",
  disabled,
  href,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  tone?: Tone;
  disabled?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const className = cn(
    "flex min-h-12 w-full items-center gap-2.5 rounded-[14px] px-3.5 py-2 text-left text-sm leading-[19px] font-extrabold no-underline transition-opacity hover:opacity-80 disabled:cursor-default disabled:opacity-50",
    FOCUS,
    TONES[tone],
  );
  const body = (
    <>
      <Icon aria-hidden className="size-[18px] shrink-0" />
      <span className="min-w-0 flex-1">{label}</span>
    </>
  );
  if (href) {
    return (
      <Link href={href} className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(className, "cursor-pointer")}
    >
      {body}
    </button>
  );
}
