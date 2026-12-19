-- Remboursements après remise : diagnostic en LECTURE SEULE.
-- Avant le correctif, une commande dont la réception était confirmée (vendeur
-- payé) pouvait encore être annulée ou remboursée par l'API : l'acheteur
-- était remboursé en gardant l'article, le stock remontait, et une reprise
-- (montant recalculé) était prise sur le vendeur.
-- Aucune requête ne modifie la base.
--
--   psql "$DATABASE_URL" -f scripts/diagnose-refund-after-handover.sql

BEGIN TRANSACTION READ ONLY;

\echo '1. Commandes remboursées ou annulées APRÈS le paiement du vendeur'
SELECT o.id                                  AS commande,
       s.slug                                AS boutique,
       o.status,
       p.currency,
       o."productCents"                      AS prix,
       o."escrowReleasedAt"                  AS vendeur_paye_le,
       e."createdAt"                         AS rembourse_le,
       CASE WHEN e."actorUserId" = o."buyerId" THEN 'acheteur'
            WHEN e."actorUserId" = s."ownerUserId" THEN 'propriétaire'
            ELSE 'autre' END                 AS declenche_par,
       e.note,
       esc."amountCents"                     AS verse_au_vendeur,
       -clw."amountCents"                    AS repris_au_vendeur
FROM "order" o
JOIN shop s     ON s.id = o."shopId"
JOIN product p  ON p.id = o."productId"
LEFT JOIN LATERAL (
  SELECT d."createdAt", d."actorUserId", d.note
  FROM delivery_event d
  WHERE d."orderId" = o.id AND d.status IN ('CANCELLED', 'REFUNDED')
  ORDER BY d."createdAt" DESC LIMIT 1
) e ON TRUE
LEFT JOIN wallet_transaction esc
  ON esc.reference = 'ESC-' || LEFT(o.id, 8) AND esc.metadata ->> 'orderId' = o.id
LEFT JOIN wallet_transaction clw
  ON clw.reference = 'CLW-' || LEFT(o.id, 8) AND clw.metadata ->> 'orderId' = o.id
WHERE o."escrowReleasedAt" IS NOT NULL
  AND o.status IN ('CANCELLED', 'REFUNDED')
  AND NOT EXISTS ( -- remboursements décidés par le support : normaux
    SELECT 1 FROM wallet_transaction ref
    WHERE ref.reference = 'REF-' || LEFT(o.id, 8)
      AND ref.metadata ->> 'orderId' = o.id
      AND ref.metadata ->> 'orderRefundId' IS NOT NULL)
ORDER BY e."createdAt" DESC NULLS LAST
LIMIT 200;
-- declenche_par = 'acheteur' : remboursé en gardant l'article (à examiner).
-- verse_au_vendeur ≠ repris_au_vendeur : la reprise recalculée était fausse.

\echo '2. Total par devise'
SELECT p.currency, COUNT(*) AS commandes, SUM(o."productCents") AS rembourse_total
FROM "order" o
JOIN product p ON p.id = o."productId"
WHERE o."escrowReleasedAt" IS NOT NULL
  AND o.status IN ('CANCELLED', 'REFUNDED')
  AND NOT EXISTS ( -- remboursements décidés par le support : normaux
    SELECT 1 FROM wallet_transaction ref
    WHERE ref.reference = 'REF-' || LEFT(o.id, 8)
      AND ref.metadata ->> 'orderId' = o.id
      AND ref.metadata ->> 'orderRefundId' IS NOT NULL)
GROUP BY p.currency;

\echo '3. Commandes remboursées puis remises en route : vendeur payé quand même'
SELECT o.id               AS commande,
       s.slug             AS boutique,
       o.status,
       ref.currency,
       ref."amountCents"  AS rembourse_acheteur,
       ref."createdAt"    AS rembourse_le,
       esc."amountCents"  AS verse_au_vendeur,
       esc."createdAt"    AS vendeur_paye_le
FROM wallet_transaction ref
JOIN "order" o ON o.id = ref.metadata ->> 'orderId'
JOIN shop s    ON s.id = o."shopId"
JOIN wallet_transaction esc
  ON esc.reference = 'ESC-' || LEFT(o.id, 8) AND esc.metadata ->> 'orderId' = o.id
WHERE ref.type = 'REFUND' AND ref.status = 'SUCCESS'
  AND ref.reference = 'REF-' || LEFT(o.id, 8)
  AND esc."createdAt" > ref."createdAt"
ORDER BY esc."createdAt" DESC
LIMIT 200;

ROLLBACK;
