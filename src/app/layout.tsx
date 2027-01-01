import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import { AppShell } from "@/components/layout/app-shell";
import { LaunchSplash } from "@/components/launch-splash";
import { PageLoader } from "@/components/page-loader";
import { Providers } from "@/components/providers";
import { getAppName } from "@/lib/app-name";
import { DEFAULT_SHARE_IMAGE, siteUrl } from "@/lib/seo";
import { USER_LOCALE_COOKIE, normalizeUserLocale } from "@/lib/user-locale";
import "./globals.css";

const dmSans = localFont({
  src: "./fonts/dm-sans-latin-wght.woff2",
  variable: "--font-dm-sans",
  weight: "100 1000",
  display: "swap",
});

const spaceGrotesk = localFont({
  src: "./fonts/space-grotesk-latin-wght.woff2",
  variable: "--font-space-grotesk",
  weight: "300 700",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark",
  // iOS : resizes-content réduit trop le layout (nav au milieu de l’écran).
  interactiveWidget: "resizes-visual",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f3f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0f" },
  ],
};

export const metadata: Metadata = {
  // Adresses complètes des aperçus de partage et des liens canoniques.
  metadataBase: new URL(siteUrl()),
  title: "Kuetu Shop — Marketplace de confiance",
  description:
    "Achetez et vendez en sécurité avec portefeuille Mobile Money prépayé.",
  openGraph: {
    siteName: "Kuetu Shop",
    type: "website",
    locale: "fr_FR",
    images: [DEFAULT_SHARE_IMAGE],
  },
  appleWebApp: {
    capable: true,
    title: "Kuetu Shop",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png", sizes: "256x256" },
      { url: "/icon-32.png", type: "image/png", sizes: "32x32" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

async function LocaleProviders({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const locale = normalizeUserLocale(jar.get(USER_LOCALE_COOKIE)?.value);
  return (
    <Providers initialLocale={locale}>
      <AppShell appName={getAppName()}>{children}</AppShell>
    </Providers>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="fr"
      suppressHydrationWarning
      className={`${dmSans.variable} ${spaceGrotesk.variable} dark`}
    >
      <body className="overflow-hidden font-sans antialiased">
        <LaunchSplash />
        <Suspense fallback={<PageLoader fullScreen />}>
          <LocaleProviders>{children}</LocaleProviders>
        </Suspense>
      </body>
    </html>
  );
}
