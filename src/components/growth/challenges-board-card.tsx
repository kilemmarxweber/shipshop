"use client";

import { ChevronRight, Hourglass, Loader2, Ticket, Trophy } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { ChallengeCardModel } from "@/lib/growth/challenge-place";
import {
  challengeTheme,
  eventDateLabel,
  timeLeftLabel,
  type ChallengeTheme,
} from "@/lib/growth/challenge-theme";
import { cn, formatMoney } from "@/lib/utils";

/**
 * Carte plein écran du fil : « Challenges du moment », comme « Boutiques
 * près de toi ». Le 1er challenge est mis en avant ; chaque challenge prend
 * les couleurs de sa catégorie. Port de `ChallengesBoardCard` mobile.
 *
 * Sur tablette la carte prend la place de 2 cards : le contenu passe alors
 * en 2 colonnes (selon la largeur de la carte, pas celle de l'écran).
 */
export function ChallengesBoardCard({
  challenges,
  busyId,
  onJoin,
}: {
  challenges: ChallengeCardModel[];
  busyId: string | null;
  onJoin: (challenge: ChallengeCardModel) => void;
}) {
  const [featured, ...others] = challenges;
  if (!featured) return null;
  return (
    <div className="@container size-full overflow-y-auto bg-[#0B0B10] text-white">
      <div className="flex min-h-full flex-col justify-center px-4 pt-24 pb-28 @xl:h-full @xl:px-5 @xl:pt-14 @xl:pb-5">
        <div className="mx-auto w-full max-w-md @xl:flex @xl:min-h-0 @xl:max-w-none @xl:flex-1 @xl:flex-col">
          <div className="flex items-center gap-2">
            <Trophy className="size-5 text-[#FFB020]" />
            <h2 className="text-[22px] font-black">Challenges du moment</h2>
          </div>
          <p className="mt-1 text-[13px] font-semibold text-white/65">
            Relève un défi, gagne des points, découvre les événements
          </p>
          <div className="@xl:mt-3 @xl:grid @xl:min-h-0 @xl:flex-1 @xl:grid-cols-2 @xl:gap-3">
            <Featured
              challenge={featured}
              busy={busyId === featured.id}
              onJoin={() => onJoin(featured)}
              wide={others.length === 0}
            />
            {others.length > 0 ? (
              <div className="mt-2.5 space-y-2 @xl:mt-0 @xl:flex @xl:min-h-0 @xl:flex-col @xl:space-y-0 @xl:gap-2">
                {others.slice(0, 3).map((challenge) => (
                  <CompactRow
                    key={challenge.id}
                    challenge={challenge}
                    busy={busyId === challenge.id}
                    onJoin={() => onJoin(challenge)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function ctaLabel(challenge: ChallengeCardModel, small = false) {
  if (challenge.done) return challenge.event ? "Voir l’event" : "✓ Relevé";
  return challenge.event && !small ? "Je relève · Billets" : "Je relève";
}

function EventChip({
  challenge,
  theme,
}: {
  challenge: ChallengeCardModel;
  theme: ChallengeTheme;
}) {
  const event = challenge.event;
  if (!event) return null;
  const when = eventDateLabel(event.startsAt);
  const price =
    event.fromPriceCents != null
      ? `dès ${formatMoney(event.fromPriceCents, event.currency)}`
      : null;
  return (
    <Link
      href={`/events/${event.id}`}
      aria-label={`Événement ${event.title}`}
      className="flex items-center gap-2 rounded-xl border bg-black/35 p-2"
      style={{ borderColor: `${theme.accent}88` }}
    >
      <Ticket className="size-3.5 shrink-0" style={{ color: theme.accent }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-extrabold">{event.title}</span>
        <span className="mt-px block truncate text-[11px] font-semibold text-white/85">
          {[when, event.city, price].filter(Boolean).join(" · ")}
        </span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-white/80" />
    </Link>
  );
}

function Cta({
  challenge,
  theme,
  busy,
  small,
  onJoin,
}: {
  challenge: ChallengeCardModel;
  theme: ChallengeTheme;
  busy: boolean;
  small?: boolean;
  onJoin: () => void;
}) {
  const router = useRouter();
  const done = challenge.done;
  return (
    <button
      type="button"
      disabled={busy || (done && !challenge.event)}
      onClick={() => {
        if (!done) onJoin();
        else if (challenge.event) router.push(`/events/${challenge.event.id}`);
      }}
      aria-label={`${ctaLabel(challenge)} : ${challenge.title}`}
      className={
        small
          ? "inline-flex h-8 min-w-[84px] shrink-0 items-center justify-center gap-1 rounded-full px-3 text-xs font-black"
          : "inline-flex h-10 min-w-28 shrink-0 items-center justify-center rounded-full px-4 text-sm font-black"
      }
      style={{
        backgroundColor: done ? "rgba(255,255,255,0.14)" : theme.accent,
        color: done ? "#fff" : theme.onAccent,
      }}
    >
      {busy ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <>
          {small && challenge.event && !done ? <Ticket className="size-3" /> : null}
          <span className="truncate">{ctaLabel(challenge, small)}</span>
        </>
      )}
    </button>
  );
}

function Featured({
  challenge,
  busy,
  onJoin,
  wide,
}: {
  challenge: ChallengeCardModel;
  busy: boolean;
  onJoin: () => void;
  /** Seul challenge : il occupe toute la largeur sur tablette. */
  wide?: boolean;
}) {
  const theme = challengeTheme(challenge.category, Boolean(challenge.event));
  const Icon = theme.icon;
  const cover = challenge.coverUrl ?? challenge.event?.imageUrl ?? null;
  const left = timeLeftLabel(challenge.endsAt);
  const faces = (challenge.participants ?? []).slice(0, 4);
  return (
    <div
      className={cn(
        "relative mt-3.5 flex min-h-[280px] flex-col justify-end overflow-hidden rounded-[20px] @xl:mt-0 @xl:min-h-0",
        wide && "@xl:col-span-2",
      )}
      style={{
        backgroundImage: `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})`,
      }}
    >
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" className="absolute inset-0 size-full object-cover opacity-55" />
      ) : null}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: `linear-gradient(to bottom, transparent, ${theme.gradient[0]})` }}
      />
      <div className="relative space-y-2 p-3.5">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-[10px] px-2 py-1 text-[11px] font-black"
            style={{ backgroundColor: theme.accent, color: theme.onAccent }}
          >
            <Icon className="size-3" />
            {challenge.category && !challenge.event ? challenge.category : theme.label}
          </span>
          {left ? (
            <span className="inline-flex items-center gap-1 rounded-[10px] bg-black/40 px-2 py-1 text-[11px] font-extrabold">
              <Hourglass className="size-[11px]" />
              {left}
            </span>
          ) : null}
        </div>
        <h3 className="line-clamp-2 text-[21px] font-black leading-tight @xl:line-clamp-1 @3xl:line-clamp-2">{challenge.title}</h3>
        <p className="line-clamp-2 text-[13px] leading-[18px] text-white/90 @xl:line-clamp-1 @3xl:line-clamp-2">{challenge.body}</p>
        <EventChip challenge={challenge} theme={theme} />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center">
            {faces.map((face, index) => (
              <span
                key={`${face.name}-${index}`}
                className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full border-[1.5px] border-white bg-[#444] text-[10px] font-extrabold"
                style={{ marginLeft: index ? -8 : 0 }}
              >
                {face.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={face.image} alt="" className="size-full object-cover" />
                ) : (
                  face.name.slice(0, 1).toUpperCase()
                )}
              </span>
            ))}
            <span className="ml-2 truncate text-xs font-bold">
              {challenge.completions > 0
                ? `${challenge.completions} participant${challenge.completions > 1 ? "s" : ""}`
                : "Sois le premier !"}
            </span>
          </div>
          <Cta challenge={challenge} theme={theme} busy={busy} onJoin={onJoin} />
        </div>
      </div>
    </div>
  );
}

function CompactRow({
  challenge,
  busy,
  onJoin,
}: {
  challenge: ChallengeCardModel;
  busy: boolean;
  onJoin: () => void;
}) {
  const theme = challengeTheme(challenge.category, Boolean(challenge.event));
  const Icon = theme.icon;
  const left = timeLeftLabel(challenge.endsAt);
  const when = challenge.event ? eventDateLabel(challenge.event.startsAt) : null;
  const info = (
    <>
      <span className="block truncate text-sm font-extrabold">{challenge.title}</span>
      <span className="mt-0.5 block truncate text-[11px] font-semibold text-white/80">
        {challenge.event
          ? `🎟️ ${challenge.event.title}${when ? ` · ${when}` : ""}`
          : [theme.label, left, `${challenge.completions} participants`]
              .filter(Boolean)
              .join(" · ")}
      </span>
    </>
  );
  return (
    <div
      className="flex items-center gap-2.5 rounded-2xl border p-2.5 @xl:min-h-0 @xl:flex-1"
      style={{
        borderColor: `${theme.accent}44`,
        backgroundImage: `linear-gradient(90deg, ${theme.gradient[1]}55, ${theme.gradient[0]}AA)`,
      }}
    >
      <span
        className="grid size-[38px] shrink-0 place-items-center rounded-xl"
        style={{ backgroundColor: theme.accent, color: theme.onAccent }}
      >
        <Icon className="size-[18px]" />
      </span>
      {challenge.event ? (
        <Link
          href={`/events/${challenge.event.id}`}
          aria-label={`Événement ${challenge.event.title}`}
          className="min-w-0 flex-1"
        >
          {info}
        </Link>
      ) : (
        <span className="min-w-0 flex-1">{info}</span>
      )}
      <Cta challenge={challenge} theme={theme} busy={busy} small onJoin={onJoin} />
    </div>
  );
}
