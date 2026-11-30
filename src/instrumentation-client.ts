import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "@/lib/monitoring/sentry-scrub";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 0,
    ignoreErrors: [
      "has no method 'updateFrom'",
      "NetworkError when attempting to fetch resource",
      "Failed to fetch",
      "Load failed",
      "AbortError",
      /^aborted$/i,
    ],
    beforeSend(event) {
      return scrubSentryEvent(event);
    },
    beforeBreadcrumb(breadcrumb) {
      return (
        scrubSentryEvent({ breadcrumbs: [breadcrumb] })?.breadcrumbs?.[0] ??
        null
      );
    },
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
