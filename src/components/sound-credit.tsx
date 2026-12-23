"use client";

import { Music2 } from "lucide-react";
import { useEffect, useState } from "react";

type Credit = {
  title: string;
  artist: string;
  licenseLabel: string;
  licenseUrl: string | null;
  sourceUrl: string | null;
  creatorUrl: string | null;
};

/**
 * Attribution de la musique d'un article (titre, artiste, licence, liens
 * vers la page d'origine et la licence). Rien pour un son sans licence à
 * créditer.
 */
export function SoundCredit({ soundtrackId, className = "" }: { soundtrackId?: string | null; className?: string }) {
  const [credit, setCredit] = useState<{ id: string; value: Credit | null } | null>(null);
  useEffect(() => {
    if (!soundtrackId) return;
    let alive = true;
    void fetch(`/api/soundtracks/credit?id=${encodeURIComponent(soundtrackId)}`)
      .then((res) => (res.ok ? res.json() : { credit: null }))
      .then((json: { credit: Credit | null }) => {
        if (alive) setCredit({ id: soundtrackId, value: json.credit });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [soundtrackId]);
  const value = credit && credit.id === soundtrackId ? credit.value : null;
  if (!value) return null;
  const link = "underline underline-offset-2 hover:text-foreground";
  return (
    <p className={`flex items-center gap-1.5 text-[11px] text-muted-foreground ${className}`}>
      <Music2 className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        {value.sourceUrl ? (
          <a href={value.sourceUrl} target="_blank" rel="noopener noreferrer" className={link}>
            {value.title}
          </a>
        ) : (
          value.title
        )}
        {" — "}
        {value.creatorUrl ? (
          <a href={value.creatorUrl} target="_blank" rel="noopener noreferrer" className={link}>
            {value.artist}
          </a>
        ) : (
          value.artist
        )}
        {" · "}
        {value.licenseUrl ? (
          <a href={value.licenseUrl} target="_blank" rel="license noopener noreferrer" className={link}>
            {value.licenseLabel}
          </a>
        ) : (
          value.licenseLabel
        )}
      </span>
    </p>
  );
}
