-- ShipPro : diagnostic de « Solde du pot insuffisant », LECTURE SEULE.
-- Aucune requête ne modifie la base (uniquement des SELECT, dans une
-- transaction en lecture seule).
--
--   psql "$DATABASE_URL" -v slug=findlandstore -f scripts/diagnose-shippro.sql

BEGIN TRANSACTION READ ONLY;

\echo '1. Boutique, devise, prix ShipPro et pots du portefeuille du propriétaire'
SELECT s.slug,
       s.currency,
       s."fxCdfPerUsd",
       s."fxKwPerUsd",
       s."proUntil",
       CASE s.currency WHEN 'CDF' THEN 1000 * s."fxCdfPerUsd"
                       WHEN 'KW'  THEN 1000 * s."fxKwPerUsd"
                       ELSE 1000 END                        AS prix_shippro_centimes,
       CASE s.currency WHEN 'CDF' THEN w."cdfCents"
                       WHEN 'KW'  THEN w."kwCents"
                       ELSE w."usdCents" END                AS solde_total,
       CASE s.currency WHEN 'CDF' THEN w."vendorCdfCents"
                       WHEN 'KW'  THEN w."vendorKwCents"
                       ELSE w."vendorUsdCents" END          AS pot_ventes,
       CASE s.currency WHEN 'CDF' THEN w."buyerCdfCents"
                       WHEN 'KW'  THEN w."buyerKwCents"
                       ELSE w."buyerUsdCents" END           AS pot_recharges,
       CASE s.currency WHEN 'CDF' THEN w."courierCdfCents"
                       WHEN 'KW'  THEN w."courierKwCents"
                       ELSE w."courierUsdCents" END         AS pot_livraisons
FROM shop s
LEFT JOIN wallet w ON w."userId" = s."ownerUserId"
WHERE s.slug = :'slug';
-- Cause confirmée si : solde_total >= 1000 (ancien prix débité) et
-- pot_ventes < 1000. L'ancienne route ne débitait que le pot Ventes.

\echo '2. Journal : somme des écritures réussies par devise, comparée au solde'
SELECT t.currency,
       SUM(t."amountCents")                     AS somme_journal,
       CASE t.currency WHEN 'CDF' THEN w."cdfCents"
                       WHEN 'KW'  THEN w."kwCents"
                       ELSE w."usdCents" END    AS solde_portefeuille,
       COUNT(*)                                 AS ecritures
FROM shop s
JOIN wallet w ON w."userId" = s."ownerUserId"
JOIN wallet_transaction t ON t."walletId" = w.id AND t.status = 'SUCCESS'
WHERE s.slug = :'slug'
GROUP BY t.currency, w."cdfCents", w."kwCents", w."usdCents";
-- Un écart n'est pas forcément une erreur (anciens soldes saisis avant le
-- journal) : à examiner avant toute correction.

\echo '3. 30 dernières écritures du portefeuille du propriétaire'
SELECT t."createdAt", t.type, t.currency, t."amountCents", t."balanceAfterCents",
       t.status, t.reference
FROM shop s
JOIN wallet w ON w."userId" = s."ownerUserId"
JOIN wallet_transaction t ON t."walletId" = w.id
WHERE s.slug = :'slug'
ORDER BY t."createdAt" DESC
LIMIT 30;

\echo '4. Achats ShipPro réussis de cette boutique (aucun ne doit dater des erreurs 500)'
SELECT t."createdAt", t.currency, t."amountCents", t.metadata
FROM shop s
JOIN wallet_transaction t ON t.reference = 'PRO-' || LEFT(s.id, 8)
WHERE s.slug = :'slug'
ORDER BY t."createdAt" DESC;

\echo '5. Anciens achats ShipPro facturés 1000 centimes hors USD (10 CDF au lieu de 10 $US)'
SELECT t.currency, COUNT(*) AS achats, SUM(-t."amountCents") AS total_centimes
FROM wallet_transaction t
WHERE t.reference LIKE 'PRO-%'
  AND t.status = 'SUCCESS'
  AND t.currency <> 'USD'
  AND t."amountCents" = -1000
GROUP BY t.currency;

\echo '6. Portefeuilles incohérents (tous) : pot négatif, ou pots stockés > solde'
SELECT w.id,
       w."usdCents", w."vendorUsdCents" + w."buyerUsdCents" + w."courierUsdCents" AS pots_usd,
       w."cdfCents", w."vendorCdfCents" + w."buyerCdfCents" + w."courierCdfCents" AS pots_cdf,
       w."kwCents",  w."vendorKwCents"  + w."buyerKwCents"  + w."courierKwCents"  AS pots_kw
FROM wallet w
WHERE LEAST(w."usdCents", w."cdfCents", w."kwCents",
            w."vendorUsdCents", w."buyerUsdCents", w."courierUsdCents",
            w."vendorCdfCents", w."buyerCdfCents", w."courierCdfCents",
            w."vendorKwCents",  w."buyerKwCents",  w."courierKwCents") < 0
   OR w."vendorUsdCents" + w."buyerUsdCents" + w."courierUsdCents" > w."usdCents"
   OR w."vendorCdfCents" + w."buyerCdfCents" + w."courierCdfCents" > w."cdfCents"
   OR w."vendorKwCents"  + w."buyerKwCents"  + w."courierKwCents"  > w."kwCents"
LIMIT 50;

ROLLBACK;
