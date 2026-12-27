"use client";

import { useEffect, useRef } from "react";
import { holdFeedAudio } from "@/lib/feed-audio-focus";
import { holdFeedPlayback } from "@/lib/try-play-media";

function playAgain(list: HTMLMediaElement[]) {
  for (const media of list) {
    if (!media.isConnected) continue;
    media.muted = false;
    void media.play().catch(() => undefined);
  }
}

/**
 * Coupe ce qu'on écoute tant que `quiet` est vrai (achat, recharge), puis le
 * relance là où il était. Une page quittée entre-temps n'est pas relancée.
 */
export function useSilenceWhile(quiet: boolean) {
  const heardRef = useRef<HTMLMediaElement[]>([]);

  useEffect(
    () => () => {
      heardRef.current = [];
    },
    [],
  );

  useEffect(() => {
    if (!quiet) {
      playAgain(heardRef.current);
      heardRef.current = [];
      return;
    }
    const heard = [...document.querySelectorAll<HTMLMediaElement>("audio, video")].filter(
      (media) => !media.paused && !media.muted,
    );
    if (heard.length) heardRef.current = heard;
    // Rien d'autre ne démarre (défilement, toucher) et la musique garde sa place,
    // même si la fenêtre fait bouger la page.
    holdFeedPlayback(true);
    holdFeedAudio(true);
    for (const media of heard) media.pause();
    return () => {
      holdFeedPlayback(false);
      holdFeedAudio(false);
    };
  }, [quiet]);
}
