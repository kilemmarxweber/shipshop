"use client";

import { useEffect, useState } from "react";

/** Durée minimale d'affichage de la marque (comme l'app mobile). */
const BRAND_HOLD_MS = 900;
const FADE_MS = 260;
const SEEN_KEY = "shipshop.launch-seen";

/**
 * CSS dans la page (pas dans globals.css) : l'écran s'affiche correctement
 * dès le premier octet, avant même le chargement de la feuille de style.
 */
const LAUNCH_CSS = ".launch-splash{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:#0a0a0f;transition:opacity 260ms ease-out}.launch-splash[data-leaving]{opacity:0;pointer-events:none}html[data-launch=\"seen\"] .launch-splash{display:none}.launch-splash-logo{width:min(300px,62vw);height:auto;aspect-ratio:1;object-fit:contain}.launch-splash-credit{position:absolute;left:24px;right:24px;bottom:max(28px,calc(env(safe-area-inset-bottom) + 24px));margin:0;text-align:center;font-family:var(--font-dm-sans),system-ui,sans-serif;font-size:16px;font-weight:600;letter-spacing:0.4px;color:rgb(255 255 255 / 0.72)}@media (prefers-reduced-motion:reduce){.launch-splash{transition:none}}";

/**
 * Écran de lancement : logo Kwetu Shop au centre, « From Klambocore » en bas.
 *
 * - Rendu côté serveur : visible dès le premier affichage, avant le JS.
 * - Une fois par session d'onglet : le script inline marque `<html>` et la
 *   CSS le masque aussitôt aux ouvertures suivantes (pas de flash).
 * - Retiré quand la page est interactive, après 900 ms au minimum.
 */
export function LaunchSplash() {
  const [phase, setPhase] = useState<"shown" | "leaving" | "gone">("shown");

  useEffect(() => {
    // Déjà vu dans cet onglet : la CSS le masque déjà (display: none).
    if (document.documentElement.dataset.launch === "seen") return;
    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      // Navigation privée : l'écran reviendra simplement à la prochaine ouverture.
    }
    const wait = Math.max(0, BRAND_HOLD_MS - performance.now());
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let fade: ReturnType<typeof setTimeout> | undefined;
    const hold = setTimeout(() => {
      if (reduce) {
        setPhase("gone");
        return;
      }
      setPhase("leaving");
      fade = setTimeout(() => setPhase("gone"), FADE_MS);
    }, wait);
    return () => {
      clearTimeout(hold);
      if (fade) clearTimeout(fade);
    };
  }, []);

  if (phase === "gone") return null;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: LAUNCH_CSS }} />
      <script
        // Avant l'hydratation : déjà vu dans cet onglet → masqué par la CSS.
        dangerouslySetInnerHTML={{
          __html: `try{if(sessionStorage.getItem("${SEEN_KEY}"))document.documentElement.dataset.launch="seen"}catch(e){}`,
        }}
      />
      <div
        id="shipshop-launch"
        className="launch-splash"
        data-leaving={phase === "leaving" ? "" : undefined}
        role="status"
        aria-label="Kwetu Shop · From Klambocore"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/splash-icon.webp"
          alt=""
          width={600}
          height={600}
          fetchPriority="high"
          className="launch-splash-logo"
        />
        <p className="launch-splash-credit">From Klambocore</p>
      </div>
    </>
  );
}
