-- Reprend dans les gains Kwetu Shop ce qui a été encaissé avant leur suivi :
-- ShopBoost, ShopPro et la part plateforme (20 %) des cadeaux.
-- Rejouable sans doublon (sourceRef unique) ; la trésorerie n'augmente que des
-- lignes réellement ajoutées.
WITH boost AS (
  INSERT INTO "platform_fee"
    ("id", "kind", "amountCents", "currency", "amountUsdCents", "grossFeeCents", "netAmountCents", "shopId", "sourceRef", "createdAt")
  SELECT
    'bf_' || wt."id",
    'BOOST'::"PlatformFeeKind",
    -wt."amountCents",
    wt."currency",
    (CASE wt."currency"
      WHEN 'CDF' THEN FLOOR((-wt."amountCents")::numeric / GREATEST(COALESCE(s."fxCdfPerUsd", 2400), 1))
      WHEN 'KW' THEN FLOOR((-wt."amountCents")::numeric / GREATEST(COALESCE(s."fxKwPerUsd", 1), 1))
      ELSE -wt."amountCents"
    END)::int,
    -wt."amountCents",
    -wt."amountCents",
    s."id",
    'wtx:' || wt."id",
    wt."createdAt"
  FROM "wallet_transaction" wt
  LEFT JOIN "product" p ON p."id" = wt."metadata" ->> 'productId'
  LEFT JOIN "shop" s ON s."id" = p."shopId"
  WHERE wt."type" = 'PLATFORM_FEE'
    AND wt."status" = 'SUCCESS'
    AND wt."amountCents" < 0
    AND wt."reference" LIKE 'BOOST-%'
  ON CONFLICT ("sourceRef") DO NOTHING
  RETURNING "currency", "netAmountCents"
),
pro AS (
  INSERT INTO "platform_fee"
    ("id", "kind", "amountCents", "currency", "amountUsdCents", "grossFeeCents", "netAmountCents", "shopId", "sourceRef", "createdAt")
  SELECT
    'bf_' || wt."id",
    'PRO'::"PlatformFeeKind",
    -wt."amountCents",
    wt."currency",
    COALESCE(
      (wt."metadata" ->> 'usdCents')::int,
      (CASE wt."currency"
        WHEN 'CDF' THEN FLOOR((-wt."amountCents")::numeric / GREATEST(COALESCE(s."fxCdfPerUsd", 2400), 1))
        WHEN 'KW' THEN FLOOR((-wt."amountCents")::numeric / GREATEST(COALESCE(s."fxKwPerUsd", 1), 1))
        ELSE -wt."amountCents"
      END)::int
    ),
    -wt."amountCents",
    -wt."amountCents",
    s."id",
    'wtx:' || wt."id",
    wt."createdAt"
  FROM "wallet_transaction" wt
  LEFT JOIN "shop" s ON s."id" = wt."metadata" ->> 'shopId'
  WHERE wt."type" = 'PLATFORM_FEE'
    AND wt."status" = 'SUCCESS'
    AND wt."amountCents" < 0
    AND wt."reference" LIKE 'PRO-%'
    AND wt."metadata" ->> 'kind' = 'SHIPPRO'
  ON CONFLICT ("sourceRef") DO NOTHING
  RETURNING "currency", "netAmountCents"
),
gift AS (
  INSERT INTO "platform_fee"
    ("id", "kind", "amountCents", "currency", "amountUsdCents", "grossFeeCents", "netAmountCents", "sourceRef", "createdAt")
  SELECT
    'bf_' || g."id",
    'GIFT'::"PlatformFeeKind",
    ROUND(g."amountCents" * 0.2)::int,
    'USD',
    ROUND(g."amountCents" * 0.2)::int,
    ROUND(g."amountCents" * 0.2)::int,
    ROUND(g."amountCents" * 0.2)::int,
    'gift:' || g."id",
    g."createdAt"
  FROM "creator_gift" g
  WHERE ROUND(g."amountCents" * 0.2) > 0
  ON CONFLICT ("sourceRef") DO NOTHING
  RETURNING "currency", "netAmountCents"
),
added AS (
  SELECT * FROM boost
  UNION ALL SELECT * FROM pro
  UNION ALL SELECT * FROM gift
)
INSERT INTO "platform_treasury" ("id", "usdCents", "cdfCents", "kwCents", "updatedAt")
SELECT
  'chipshop',
  COALESCE(SUM("netAmountCents") FILTER (WHERE "currency" NOT IN ('CDF', 'KW')), 0)::int,
  COALESCE(SUM("netAmountCents") FILTER (WHERE "currency" = 'CDF'), 0)::int,
  COALESCE(SUM("netAmountCents") FILTER (WHERE "currency" = 'KW'), 0)::int,
  NOW()
FROM added
HAVING COUNT(*) > 0
ON CONFLICT ("id") DO UPDATE SET
  "usdCents" = "platform_treasury"."usdCents" + EXCLUDED."usdCents",
  "cdfCents" = "platform_treasury"."cdfCents" + EXCLUDED."cdfCents",
  "kwCents" = "platform_treasury"."kwCents" + EXCLUDED."kwCents",
  "updatedAt" = NOW();
