-- Supervision des livraisons : échéance figée, historique des affectations et
-- des heures annoncées, plaintes, interventions. Ajouts seulement.

ALTER TABLE "order" ADD COLUMN "deliveryDueAt" TIMESTAMP(3);
ALTER TABLE "order" ADD COLUMN "delayAlertLevel" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "delivery_supervision_setting" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "graceMinutes" INTEGER NOT NULL DEFAULT 60,
  "lateAlertMinutes" INTEGER NOT NULL DEFAULT 15,
  "majorLateMinutes" INTEGER NOT NULL DEFAULT 60,
  "complaintEscalationHours" INTEGER NOT NULL DEFAULT 24,
  "transferAlertMinutes" INTEGER NOT NULL DEFAULT 30,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delivery_supervision_setting_pkey" PRIMARY KEY ("id")
);
INSERT INTO "delivery_supervision_setting" ("id") VALUES ('default');

CREATE TABLE "delivery_assignment" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "courierId" TEXT NOT NULL,
  "courierName" TEXT NOT NULL,
  "companyId" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "pickedUpAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "endReason" TEXT,
  CONSTRAINT "delivery_assignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "delivery_assignment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "delivery_assignment_orderId_idx" ON "delivery_assignment"("orderId");
CREATE INDEX "delivery_assignment_companyId_startedAt_idx" ON "delivery_assignment"("companyId", "startedAt");

CREATE TABLE "delivery_eta_log" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "etaAt" TIMESTAMP(3) NOT NULL,
  "previousEtaAt" TIMESTAMP(3),
  "courierId" TEXT,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "delivery_eta_log_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "delivery_eta_log_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "delivery_eta_log_orderId_createdAt_idx" ON "delivery_eta_log"("orderId", "createdAt");

CREATE TABLE "delivery_complaint" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "buyerId" TEXT NOT NULL,
  "companyId" TEXT,
  "courierId" TEXT,
  "reason" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NEW',
  "partnerReply" TEXT,
  "resolution" TEXT,
  "escalatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "delivery_complaint_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "delivery_complaint_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "delivery_complaint_orderId_idx" ON "delivery_complaint"("orderId");
CREATE INDEX "delivery_complaint_status_createdAt_idx" ON "delivery_complaint"("status", "createdAt");
CREATE INDEX "delivery_complaint_companyId_idx" ON "delivery_complaint"("companyId");

CREATE TABLE "supervision_action" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "companyId" TEXT,
  "courierId" TEXT,
  "orderId" TEXT,
  "complaintId" TEXT,
  "incidentId" TEXT,
  "reason" TEXT NOT NULL,
  "actorUserId" TEXT,
  "actorName" TEXT NOT NULL,
  "details" JSONB,
  "response" TEXT,
  "respondedAt" TIMESTAMP(3),
  "contest" TEXT,
  "contestedAt" TIMESTAMP(3),
  "contestDecision" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supervision_action_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "supervision_action_companyId_createdAt_idx" ON "supervision_action"("companyId", "createdAt");
CREATE INDEX "supervision_action_orderId_idx" ON "supervision_action"("orderId");

-- Avant écriture : échéance figée, et heure d'acceptation qui ne passe pas au
-- livreur suivant.
CREATE FUNCTION delivery_supervision_before() RETURNS trigger AS $$
DECLARE grace INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."courierId" IS DISTINCT FROM OLD."courierId"
       AND NEW."courierPickedUpAt" IS NULL
       AND NEW."courierAcceptedAt" IS NOT DISTINCT FROM OLD."courierAcceptedAt" THEN
      NEW."courierAcceptedAt" := NULL;
      NEW."courierAtStoreAt" := NULL;
    END IF;
    IF OLD."courierPickedUpAt" IS NOT NULL AND NEW."courierPickedUpAt" IS NULL THEN
      -- Nouveau trajet (relivraison) : nouvelle échéance.
      NEW."deliveryDueAt" := NULL;
      NEW."delayAlertLevel" := 0;
    ELSIF OLD."deliveryDueAt" IS NOT NULL THEN
      NEW."deliveryDueAt" := OLD."deliveryDueAt";
    END IF;
  END IF;
  IF NEW."deliveryDueAt" IS NULL AND NEW."etaAt" IS NOT NULL AND NEW."fulfillmentType"::text = 'DELIVERY' THEN
    SELECT "graceMinutes" INTO grace FROM "delivery_supervision_setting" WHERE "id" = 'default';
    NEW."deliveryDueAt" := NEW."etaAt" + make_interval(mins => COALESCE(grace, 60));
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION delivery_supervision_after() RETURNS trigger AS $$
DECLARE
  stamp TIMESTAMP(3) := (now() AT TIME ZONE 'UTC');
  changed BOOLEAN := TG_OP = 'INSERT';
  previous_eta TIMESTAMP(3);
BEGIN
  IF NEW."fulfillmentType"::text <> 'DELIVERY' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' THEN
    changed := NEW."courierId" IS DISTINCT FROM OLD."courierId";
    IF changed THEN
      UPDATE "delivery_assignment" SET "endedAt" = stamp,
        "endReason" = CASE WHEN NEW."courierId" IS NULL THEN 'REMOVED'
                           WHEN OLD."courierPickedUpAt" IS NOT NULL THEN 'TRANSFERRED'
                           ELSE 'REASSIGNED' END
      WHERE "orderId" = NEW."id" AND "endedAt" IS NULL;
    END IF;
  END IF;

  IF changed AND NEW."courierId" IS NOT NULL THEN
    INSERT INTO "delivery_assignment" ("id", "orderId", "courierId", "courierName", "companyId", "startedAt", "acceptedAt", "pickedUpAt")
    SELECT gen_random_uuid()::text, NEW."id", c."id", c."name", c."companyId", stamp, NEW."courierAcceptedAt", NEW."courierPickedUpAt"
    FROM "courier" c WHERE c."id" = NEW."courierId";
  END IF;

  UPDATE "delivery_assignment" SET
    "acceptedAt" = COALESCE("acceptedAt", NEW."courierAcceptedAt"),
    "pickedUpAt" = COALESCE("pickedUpAt", NEW."courierPickedUpAt"),
    "deliveredAt" = COALESCE("deliveredAt", NEW."deliveredAt"),
    "failedAt" = COALESCE("failedAt", CASE WHEN NEW."deliveryStage" = 'DELIVERY_FAILED' THEN stamp END),
    "endReason" = CASE WHEN NEW."deliveredAt" IS NOT NULL THEN 'DELIVERED'
                       WHEN NEW."returnedAt" IS NOT NULL THEN 'RETURNED'
                       WHEN NEW."status"::text IN ('CANCELLED', 'REFUNDED') THEN 'CANCELLED' END,
    "endedAt" = CASE WHEN NEW."deliveredAt" IS NOT NULL OR NEW."returnedAt" IS NOT NULL
                       OR NEW."status"::text IN ('CANCELLED', 'REFUNDED') THEN stamp END
  WHERE "orderId" = NEW."id" AND "endedAt" IS NULL;

  -- Historique des heures annoncées : changement de livreur, ou écart de 5 min.
  IF NEW."etaAt" IS NOT NULL THEN
    SELECT "etaAt" INTO previous_eta FROM "delivery_eta_log"
      WHERE "orderId" = NEW."id" ORDER BY "createdAt" DESC, "id" DESC LIMIT 1;
    IF previous_eta IS NULL OR changed OR abs(extract(epoch FROM (NEW."etaAt" - previous_eta))) >= 300 THEN
      IF previous_eta IS DISTINCT FROM NEW."etaAt" THEN
        INSERT INTO "delivery_eta_log" ("id", "orderId", "etaAt", "previousEtaAt", "courierId", "reason", "createdAt")
        VALUES (gen_random_uuid()::text, NEW."id", NEW."etaAt", previous_eta, NEW."courierId",
          CASE WHEN previous_eta IS NULL THEN 'INITIAL'
               WHEN changed THEN 'COURIER_CHANGED'
               ELSE 'RECOMPUTED' END, stamp);
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER delivery_supervision_before BEFORE INSERT OR UPDATE ON "order"
  FOR EACH ROW EXECUTE FUNCTION delivery_supervision_before();
CREATE TRIGGER delivery_supervision_after AFTER INSERT OR UPDATE ON "order"
  FOR EACH ROW EXECUTE FUNCTION delivery_supervision_after();

-- Un historique ne se réécrit pas.
CREATE FUNCTION delivery_eta_log_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'delivery_eta_log : historique non modifiable';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER delivery_eta_log_frozen BEFORE UPDATE ON "delivery_eta_log"
  FOR EACH ROW EXECUTE FUNCTION delivery_eta_log_frozen();

-- Courses existantes : livreur actuel seulement (l'historique antérieur n'existe pas).
INSERT INTO "delivery_assignment" ("id", "orderId", "courierId", "courierName", "companyId", "startedAt", "acceptedAt", "pickedUpAt", "deliveredAt", "endedAt", "endReason")
SELECT gen_random_uuid()::text, o."id", c."id", c."name", c."companyId", COALESCE(o."courierAcceptedAt", o."createdAt"),
  o."courierAcceptedAt", o."courierPickedUpAt", o."deliveredAt",
  CASE WHEN o."deliveredAt" IS NOT NULL THEN o."deliveredAt" WHEN o."returnedAt" IS NOT NULL THEN o."returnedAt"
       WHEN o."status"::text IN ('DELIVERED', 'CANCELLED', 'REFUNDED') THEN o."updatedAt" END,
  CASE WHEN o."deliveredAt" IS NOT NULL OR o."status"::text = 'DELIVERED' THEN 'DELIVERED' WHEN o."returnedAt" IS NOT NULL THEN 'RETURNED'
       WHEN o."status"::text IN ('CANCELLED', 'REFUNDED') THEN 'CANCELLED' END
FROM "order" o JOIN "courier" c ON c."id" = o."courierId" WHERE o."fulfillmentType"::text = 'DELIVERY';
