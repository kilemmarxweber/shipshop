-- Delivery tracking engine + push notification engine (additive only: no drop, no rewrite)
-- AlterTable
ALTER TABLE "order" ADD COLUMN     "courierAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "courierArrivedAt" TIMESTAMP(3),
ADD COLUMN     "courierAtStoreAt" TIMESTAMP(3),
ADD COLUMN     "courierPickedUpAt" TIMESTAMP(3),
ADD COLUMN     "delayNotifiedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliveryStage" TEXT,
ADD COLUMN     "deliveryStageAt" TIMESTAMP(3),
ADD COLUMN     "etaPromisedAt" TIMESTAMP(3),
ADD COLUMN     "proximityLevel" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "returnedAt" TIMESTAMP(3),
ADD COLUMN     "trackingEndedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "delivery_event" ADD COLUMN     "fromStage" TEXT,
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "meta" JSONB,
ADD COLUMN     "stage" TEXT;

-- AlterTable
ALTER TABLE "app_notice" ADD COLUMN     "category" TEXT,
ADD COLUMN     "data" JSONB,
ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "eventType" TEXT;

-- CreateTable
CREATE TABLE "delivery_location" (
    "id" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "orderId" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracyM" DOUBLE PRECISION,
    "speedMps" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rejected" TEXT,

    CONSTRAINT "delivery_location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_proof" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "url" TEXT,
    "note" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_proof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_incident" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "courierId" TEXT,
    "reporterUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "photoUrl" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "delivery_incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_device" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "deviceName" TEXT,
    "appVersion" TEXT,
    "locale" TEXT,
    "timezone" TEXT,
    "permission" TEXT NOT NULL DEFAULT 'granted',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),
    "disabledReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_job" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "href" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "dedupeKey" TEXT NOT NULL,
    "appNoticeId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "skipReason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_delivery" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "ticketId" TEXT,
    "status" TEXT NOT NULL,
    "errorCode" TEXT,
    "receiptCheckedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preference" (
    "userId" TEXT NOT NULL,
    "messages" BOOLEAN NOT NULL DEFAULT true,
    "orders" BOOLEAN NOT NULL DEFAULT true,
    "delivery" BOOLEAN NOT NULL DEFAULT true,
    "followedShops" BOOLEAN NOT NULL DEFAULT true,
    "promotions" BOOLEAN NOT NULL DEFAULT true,
    "sponsored" BOOLEAN NOT NULL DEFAULT false,
    "recommendations" BOOLEAN NOT NULL DEFAULT true,
    "shopStreak" BOOLEAN NOT NULL DEFAULT true,
    "messagePreview" BOOLEAN NOT NULL DEFAULT true,
    "quietStart" TEXT,
    "quietEnd" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Kinshasa',
    "dailyLimit" INTEGER NOT NULL DEFAULT 8,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "delivery_location_courierId_recordedAt_idx" ON "delivery_location"("courierId", "recordedAt");

-- CreateIndex
CREATE INDEX "delivery_location_orderId_recordedAt_idx" ON "delivery_location"("orderId", "recordedAt");

-- CreateIndex
CREATE INDEX "delivery_location_receivedAt_idx" ON "delivery_location"("receivedAt");

-- CreateIndex
CREATE INDEX "delivery_proof_orderId_createdAt_idx" ON "delivery_proof"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "delivery_incident_orderId_createdAt_idx" ON "delivery_incident"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "delivery_incident_status_createdAt_idx" ON "delivery_incident"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "push_device_token_key" ON "push_device"("token");

-- CreateIndex
CREATE INDEX "push_device_userId_enabled_idx" ON "push_device"("userId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "notification_job_dedupeKey_key" ON "notification_job"("dedupeKey");

-- CreateIndex
CREATE INDEX "notification_job_status_nextAttemptAt_idx" ON "notification_job"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "notification_job_userId_createdAt_idx" ON "notification_job"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "notification_job_eventType_createdAt_idx" ON "notification_job"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "push_delivery_status_createdAt_idx" ON "push_delivery"("status", "createdAt");

-- CreateIndex
CREATE INDEX "push_delivery_ticketId_idx" ON "push_delivery"("ticketId");

-- CreateIndex
CREATE INDEX "push_delivery_jobId_idx" ON "push_delivery"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "app_notice_dedupeKey_key" ON "app_notice"("dedupeKey");

-- AddForeignKey
ALTER TABLE "delivery_location" ADD CONSTRAINT "delivery_location_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "courier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_location" ADD CONSTRAINT "delivery_location_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_proof" ADD CONSTRAINT "delivery_proof_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_incident" ADD CONSTRAINT "delivery_incident_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_job" ADD CONSTRAINT "notification_job_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_delivery" ADD CONSTRAINT "push_delivery_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "notification_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_delivery" ADD CONSTRAINT "push_delivery_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "push_device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

