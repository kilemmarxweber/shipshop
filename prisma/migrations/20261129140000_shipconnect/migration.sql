-- ShipConnect: Account uniqueness + external commerce tables

-- Deduplicate Account rows before unique index (keep newest)
DELETE FROM "account" a
USING "account" b
WHERE a."providerId" = b."providerId"
  AND a."accountId" = b."accountId"
  AND a."id" < b."id";

CREATE UNIQUE INDEX IF NOT EXISTS "account_providerId_accountId_key"
  ON "account"("providerId", "accountId");

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "ExternalConnectionKind" AS ENUM ('LOGIN', 'COMMERCE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ExternalConnectionStatus" AS ENUM (
    'DISCONNECTED', 'PENDING', 'CONNECTED', 'EXPIRED', 'REVOKED',
    'SYNCING', 'ERROR', 'PENDING_APPROVAL'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ExternalPlatform" AS ENUM (
    'GOOGLE', 'TIKTOK', 'TIKTOK_SHOP', 'FACEBOOK',
    'FACEBOOK_BUSINESS', 'INSTAGRAM_BUSINESS', 'GOOGLE_MERCHANT'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ImportJobStatus" AS ENUM (
    'PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SyncJobMode" AS ENUM ('ONE_SHOT', 'MANUAL', 'AUTO');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "external_connection" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "kind" "ExternalConnectionKind" NOT NULL,
  "status" "ExternalConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
  "externalAccountId" TEXT,
  "externalAccountName" TEXT,
  "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "accessTokenEnc" TEXT,
  "refreshTokenEnc" TEXT,
  "tokenExpiresAt" TIMESTAMP(3),
  "lastSyncAt" TIMESTAMP(3),
  "lastError" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "connectedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "external_connection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "external_shop" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "currency" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "shipShopId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "external_shop_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "external_catalog" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalShopId" TEXT,
  "externalId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "external_catalog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "external_product" (
  "id" TEXT NOT NULL,
  "externalShopId" TEXT,
  "externalCatalogId" TEXT,
  "platform" "ExternalPlatform" NOT NULL,
  "externalId" TEXT NOT NULL,
  "sku" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "priceCents" INTEGER,
  "currency" TEXT,
  "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "variants" JSONB NOT NULL DEFAULT '[]',
  "quantity" INTEGER,
  "status" TEXT,
  "raw" JSONB NOT NULL DEFAULT '{}',
  "importedAt" TIMESTAMP(3),
  "lastSyncedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "external_product_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "product_external_mapping" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "externalProductId" TEXT NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "externalId" TEXT NOT NULL,
  "fieldOwnership" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_external_mapping_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "external_media" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "externalId" TEXT NOT NULL,
  "title" TEXT,
  "thumbnailUrl" TEXT,
  "embedUrl" TEXT,
  "durationMs" INTEGER,
  "productId" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "external_media_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "import_job" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "connectionId" TEXT,
  "shopId" TEXT,
  "status" "ImportJobStatus" NOT NULL DEFAULT 'PENDING',
  "platform" "ExternalPlatform" NOT NULL,
  "totalItems" INTEGER NOT NULL DEFAULT 0,
  "importedItems" INTEGER NOT NULL DEFAULT 0,
  "skippedItems" INTEGER NOT NULL DEFAULT 0,
  "errorMessage" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "import_job_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "import_job_item" (
  "id" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "productId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "errorMessage" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "import_job_item_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sync_job" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "mode" "SyncJobMode" NOT NULL DEFAULT 'MANUAL',
  "status" "ImportJobStatus" NOT NULL DEFAULT 'PENDING',
  "errorMessage" TEXT,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "sync_job_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sync_history" (
  "id" TEXT NOT NULL,
  "syncJobId" TEXT NOT NULL,
  "externalId" TEXT,
  "changeType" TEXT NOT NULL,
  "detail" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sync_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "external_webhook_event" (
  "id" TEXT NOT NULL,
  "connectionId" TEXT,
  "platform" "ExternalPlatform" NOT NULL,
  "eventType" TEXT NOT NULL,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "external_webhook_event_pkey" PRIMARY KEY ("id")
);

-- FKs
DO $$ BEGIN
  ALTER TABLE "external_connection" ADD CONSTRAINT "external_connection_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_shop" ADD CONSTRAINT "external_shop_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_catalog" ADD CONSTRAINT "external_catalog_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_catalog" ADD CONSTRAINT "external_catalog_externalShopId_fkey"
    FOREIGN KEY ("externalShopId") REFERENCES "external_shop"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_product" ADD CONSTRAINT "external_product_externalShopId_fkey"
    FOREIGN KEY ("externalShopId") REFERENCES "external_shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_product" ADD CONSTRAINT "external_product_externalCatalogId_fkey"
    FOREIGN KEY ("externalCatalogId") REFERENCES "external_catalog"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "product_external_mapping" ADD CONSTRAINT "product_external_mapping_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "product_external_mapping" ADD CONSTRAINT "product_external_mapping_externalProductId_fkey"
    FOREIGN KEY ("externalProductId") REFERENCES "external_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_media" ADD CONSTRAINT "external_media_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "import_job" ADD CONSTRAINT "import_job_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "import_job" ADD CONSTRAINT "import_job_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "import_job_item" ADD CONSTRAINT "import_job_item_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "import_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "sync_job" ADD CONSTRAINT "sync_job_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "sync_job" ADD CONSTRAINT "sync_job_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "sync_history" ADD CONSTRAINT "sync_history_syncJobId_fkey"
    FOREIGN KEY ("syncJobId") REFERENCES "sync_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "external_webhook_event" ADD CONSTRAINT "external_webhook_event_connectionId_fkey"
    FOREIGN KEY ("connectionId") REFERENCES "external_connection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "external_connection_userId_platform_kind_key"
  ON "external_connection"("userId", "platform", "kind");
CREATE INDEX IF NOT EXISTS "external_connection_platform_status_idx"
  ON "external_connection"("platform", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "external_shop_connectionId_externalId_key"
  ON "external_shop"("connectionId", "externalId");
CREATE INDEX IF NOT EXISTS "external_shop_shipShopId_idx" ON "external_shop"("shipShopId");

CREATE UNIQUE INDEX IF NOT EXISTS "external_catalog_connectionId_externalId_key"
  ON "external_catalog"("connectionId", "externalId");

CREATE UNIQUE INDEX IF NOT EXISTS "external_product_platform_externalId_key"
  ON "external_product"("platform", "externalId");
CREATE INDEX IF NOT EXISTS "external_product_externalShopId_idx" ON "external_product"("externalShopId");
CREATE INDEX IF NOT EXISTS "external_product_sku_idx" ON "external_product"("sku");

CREATE UNIQUE INDEX IF NOT EXISTS "product_external_mapping_platform_externalId_key"
  ON "product_external_mapping"("platform", "externalId");
CREATE UNIQUE INDEX IF NOT EXISTS "product_external_mapping_productId_externalProductId_key"
  ON "product_external_mapping"("productId", "externalProductId");
CREATE INDEX IF NOT EXISTS "product_external_mapping_productId_idx"
  ON "product_external_mapping"("productId");

CREATE UNIQUE INDEX IF NOT EXISTS "external_media_connectionId_externalId_key"
  ON "external_media"("connectionId", "externalId");
CREATE INDEX IF NOT EXISTS "external_media_productId_idx" ON "external_media"("productId");

CREATE INDEX IF NOT EXISTS "import_job_userId_createdAt_idx" ON "import_job"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "import_job_status_createdAt_idx" ON "import_job"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "import_job_item_jobId_idx" ON "import_job_item"("jobId");

CREATE INDEX IF NOT EXISTS "sync_job_connectionId_createdAt_idx" ON "sync_job"("connectionId", "createdAt");
CREATE INDEX IF NOT EXISTS "sync_job_status_createdAt_idx" ON "sync_job"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "sync_history_syncJobId_idx" ON "sync_history"("syncJobId");

CREATE INDEX IF NOT EXISTS "external_webhook_event_platform_createdAt_idx"
  ON "external_webhook_event"("platform", "createdAt");
CREATE INDEX IF NOT EXISTS "external_webhook_event_connectionId_idx"
  ON "external_webhook_event"("connectionId");
