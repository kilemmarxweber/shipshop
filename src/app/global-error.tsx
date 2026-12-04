"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect, useState } from "react";

import { errorScreenText, errorText, isOffline, type ErrorLocale } from "@/lib/errors";

/** Langue du navigateur : le layout (et donc la langue choisie) n'est plus monté. */
function browserLocale(): ErrorLocale {
  if (typeof navigator === "undefined") return "fr";
  const tag = (navigator.language || "fr").slice(0, 2).toLowerCase();
  return tag === "en" || tag === "pt" ? tag : "fr";
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [{ locale, screen, message }] = useState(() => {
    const lang = browserLocale();
    return {
      locale: lang,
      screen: errorScreenText(lang),
      message: errorText(isOffline() ? "offline" : "unknown", lang),
    };
  });

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={locale}>
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: "max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom))",
          boxSizing: "border-box",
          textAlign: "center",
          fontFamily: '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          background: "#0B0F0D",
          color: "#fff",
          WebkitTextSizeAdjust: "100%",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- page autonome, sans next/image */}
        <img src="/fox-emoji.jpg" alt="" width={80} height={80} style={{ borderRadius: "50%" }} />
        <h1 style={{ fontSize: 20, fontWeight: 900, margin: 0 }}>{screen.title}</h1>
        <p style={{ maxWidth: 360, fontSize: 14, lineHeight: 1.45, opacity: 0.75, margin: 0 }}>
          {message}
        </p>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            height: 44,
            minWidth: 140,
            padding: "0 20px",
            border: 0,
            borderRadius: 12,
            background: "#00C853",
            color: "#fff",
            fontSize: 15,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          {screen.retry}
        </button>
      </body>
    </html>
  );
}
