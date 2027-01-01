-- Directs des événements : diffusion, minutes gratuites, forfaits, rediffusion.
-- Ajouts seulement : aucune donnée existante n'est modifiée.
ALTER TYPE "PlatformFeeKind" ADD VALUE IF NOT EXISTS 'LIVE_PASS';

ALTER TABLE "event"
  ADD COLUMN "liveEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "liveIngressId" TEXT,
  ADD COLUMN "liveStartedAt" TIMESTAMP(3),
  ADD COLUMN "liveEndedAt" TIMESTAMP(3),
  ADD COLUMN "replayPath" TEXT,
  ADD COLUMN "replayAddedAt" TIMESTAMP(3),
  ADD COLUMN "passExtendedAt" TIMESTAMP(3);

ALTER TABLE "platform_fee_settings"
  ADD COLUMN "liveDayPassCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "liveMonthPassCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "liveOrganizerShareBps" INTEGER NOT NULL DEFAULT 6000;

CREATE TYPE "LivePassKind" AS ENUM ('DAY', 'MONTH');

CREATE TABLE "event_viewer" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "access" TEXT NOT NULL DEFAULT 'PREVIEW',
  "previewStartedAt" TIMESTAMP(3),
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_viewer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "live_pass" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" "LivePassKind" NOT NULL,
  "priceCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "organizerBps" INTEGER NOT NULL,
  "organizerCents" INTEGER NOT NULL,
  "settledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_pass_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "live_pass_share" (
  "id" TEXT NOT NULL,
  "passId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "organizerUserId" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_pass_share_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_viewer_eventId_userId_key" ON "event_viewer"("eventId", "userId");
CREATE INDEX "event_viewer_userId_idx" ON "event_viewer"("userId");
CREATE INDEX "live_pass_userId_endsAt_idx" ON "live_pass"("userId", "endsAt");
CREATE INDEX "live_pass_startsAt_endsAt_idx" ON "live_pass"("startsAt", "endsAt");
CREATE INDEX "live_pass_settledAt_endsAt_idx" ON "live_pass"("settledAt", "endsAt");
CREATE UNIQUE INDEX "live_pass_share_passId_eventId_key" ON "live_pass_share"("passId", "eventId");
CREATE INDEX "live_pass_share_organizerUserId_idx" ON "live_pass_share"("organizerUserId");

ALTER TABLE "event_viewer" ADD CONSTRAINT "event_viewer_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_viewer" ADD CONSTRAINT "event_viewer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_pass" ADD CONSTRAINT "live_pass_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_pass_share" ADD CONSTRAINT "live_pass_share_passId_fkey" FOREIGN KEY ("passId") REFERENCES "live_pass"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_pass_share" ADD CONSTRAINT "live_pass_share_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
