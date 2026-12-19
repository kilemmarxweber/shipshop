-- AlterTable
ALTER TABLE "push_device" ADD COLUMN     "transport" TEXT NOT NULL DEFAULT 'expo';

-- AlterTable
ALTER TABLE "notification_preference" ADD COLUMN     "enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sound" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "vibration" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "push_delivery_deviceId_status_createdAt_idx" ON "push_delivery"("deviceId", "status", "createdAt");

