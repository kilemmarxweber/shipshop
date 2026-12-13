# ShipDeal 2.0 — architecture et migration

Ce document décrit la précommande ShipDeal 2.0 : payer un produit à l'avance, attendre son approvisionnement, puis le retirer en boutique ou se le faire livrer.

Plan fonctionnel d'origine : [ShipShop_Plan_Mise_a_jour_ShipDeal_2.0.md](ShipShop_Plan_Mise_a_jour_ShipDeal_2.0.md). API ShipDeal existante : [shipdeal-api.md](shipdeal-api.md).

## 1. Deux circuits indépendants

| Circuit | Où | Ce qui change |
|---|---|---|
| Achat classique (`REAL_STOCK`) | `purchaseProduct`, panier, `Order` | Rien. `Order.purchaseType = REAL_STOCK` par défaut. |
| ShipDeal négocié sur stock (`ShipDeal.mode = IN_STOCK`) | `/deal/[token]`, `checkoutShipDeal` | Rien : c'est le comportement actuel, toujours par défaut. |
| Précommande (`ShipDeal.mode = PREORDER`) | `src/lib/shipdeal-preorder/` | Nouveau parcours, décrit ci-dessous. |

Une précommande n'est jamais transformée en commande classique sans le dire. La commande de remise (`Order`) n'est créée qu'au moment du retrait ou de la livraison. Elle porte `purchaseType = SHIPDEAL`, et le lien `ShipDeal.orderId` relie les deux. Tout l'historique reste sur le ShipDeal (`ship_deal_event`).

## 2. Modèle de données

| Responsabilité | Table / champ |
|---|---|
| Commande ShipDeal, article, prix accepté | `ship_deal` (existant). Prix figés `publicPriceCents` / `negotiatedCents` ; plus `mode`, `stage`, variante `optionColor` / `optionSize`, `allocatedQty`, dates estimée et réelle |
| Paiement du produit | `ship_deal_payment` avec `kind = PRODUCT`, `idempotencyKey` unique, `failureReason`, `refundedAt` |
| Paiement de la livraison | `ship_deal_payment` avec `kind = DELIVERY` : référence distincte, jamais confondue avec le produit |
| Approvisionnement | `ship_deal_supply` : lot par produit et variante, quantité attendue, fournisseur, date estimée, `etaHistory` |
| Réception | `ship_deal_receipt` : quantités reçue, acceptée, endommagée et manquante ; auteur ; photos ; `idempotencyKey` unique |
| Attribution | `ship_deal_allocation` : unités d'un lot attribuées à une précommande (`ACTIVE` / `RELEASED`, la correction reste tracée) |
| Récupération | `ship_deal_fulfillment` : retrait ou livraison, adresse, devis, refus ; une ligne par demande |
| Mouvements de stock | `stock_movement` : journal signé par pool (`FREE`, `RESERVED`, `DAMAGED`) |
| Notifications | Réutilisées : `notification_job` (cloche + push, `dedupeKey` unique, nouvelles tentatives) |
| Historique, auteur | Réutilisé : `ship_deal_event`, avec 19 nouveaux types (`SUPPLY_STARTED` … `REFUNDED`) |
| Type et quantité de commande | `order.purchaseType`, `order.quantity` |
| Activation | `shop.shipDealPreorderEnabled` (boutique pilote), `shop.shipDealAutoReady` (notification automatique ou manuelle), et la variable `SHIPDEAL_PREORDER_ENABLED` côté serveur |

### Règles de stock

- `Product.quantity` reste **le stock libre à la vente**.
- Les unités reçues pour des précommandes vont dans le pool `RESERVED` et n'entrent jamais dans `Product.quantity`.
- Seul un surplus explicitement versé par le vendeur (`RELEASE_TO_FREE_STOCK`) augmente le stock libre.
- Recevoir des unités ne rend aucune précommande prête. Chaque unité doit être attribuée à une précommande précise : même produit, même variante (`variantKey`), dans la limite de la quantité payée.

### Garde-fous SQL

Ce sont des contraintes `CHECK`, ajoutées à la main dans la migration ; Prisma ne les supprime pas :

- `ship_deal.allocatedQty` est compris entre 0 et `quantity` : une précommande ne reçoit jamais plus d'unités qu'elle n'en a payées.
- Sur un lot (`ship_deal_supply`) : attribué + versé au stock ≤ accepté, et accepté + endommagé ≤ reçu. **Une unité ne peut pas être attribuée deux fois**, même en cas d'actions simultanées.
- Sur une réception (`ship_deal_receipt`) : accepté + endommagé ≤ reçu.
- `order.quantity ≥ 1`, `stock_movement.quantity ≠ 0`, frais de livraison ≥ 0, `ship_deal_payment.kind` ∈ {`PRODUCT`, `DELIVERY`}.
- La double réception est bloquée par l'index unique sur `idempotencyKey`.

## 3. Machine à états

Code : [`src/lib/shipdeal-preorder/stages.ts`](../src/lib/shipdeal-preorder/stages.ts). Tests : `stages.test.ts`, inclus dans `pnpm test:unit`.

`ShipDeal.status` garde le cycle de négociation (`PENDING → … → PAID`). Après le paiement d'une précommande, c'est `ShipDeal.stage` qui avance :

```
SUPPLY_PENDING → SUPPLYING → PARTIALLY_RECEIVED → RECEIVED → READY
  READY → FULFILLMENT_SELECTED (retrait : QR créé) → COMPLETED
  READY → DELIVERY_REQUESTED → DELIVERY_FEE_PENDING → FULFILLMENT_SELECTED (frais payés) → COMPLETED
Sorties : CANCEL_REQUESTED → CANCELLED → REFUNDED ; UNAVAILABLE → REFUNDED
```

- Chaque transition est vérifiée selon l'étape de départ **et** le rôle : `BUYER`, `SELLER` ou `SYSTEM`. Aucune route ne fixe une étape directement.
- `RECEIVED` signifie : toutes les unités sont attribuées, le colis est à vérifier. Le passage à `READY` est fait par le vendeur, ou par le système si la boutique est en mode automatique.
- La notification « prêt » n'est possible que si `canDeclareReady` est vrai : étape `RECEIVED` et toutes les unités attribuées.
- Un retard n'est pas une étape. Il est noté par `delayedAt` et `delayReason`, l'événement `SUPPLY_DELAYED` et une nouvelle date estimée. Une date estimée n'est jamais présentée comme une garantie.
- Après la remise (`FULFILLMENT_SELECTED`), il n'y a plus d'annulation directe : le circuit commande et livraison existant prend le relais.

## 4. Argent

- **Paiement du produit** : à la précommande, depuis le portefeuille interne, comme tous les achats.
- **Avance au vendeur vérifié** (`advance.ts`, migration `20261212140000_shipdeal_seller_advance`) : la précommande est réservée aux boutiques vérifiées, qui reçoivent le **prix net tout de suite** pour préparer la commande.
  - Au paiement : commission calculée comme pour une vente (palier de volume, ShipRewards) et figée sur `ShipDeal` (`sellerAdvanceCents`, `sellerAdvanceFeeCents`, `sellerAdvanceFeeBps`, `sellerAdvancedAt`). Le net est crédité au compartiment Ventes du vendeur (`ESCROW_RELEASE`, référence `ADV-SD-…`, `metadata.preorderAdvance`). Il est retirable aussitôt.
  - À la remise : `releaseEscrowToSeller` ne recrédite pas le vendeur. Il inscrit la commission figée en trésorerie (`PlatformFee` SALE de la commande de remise), puis paie le livreur et clôt la précommande.
  - Annulation, indisponible, ou commande de remise annulée : l'avance est reprise sur le portefeuille du vendeur (`ADJUSTMENT`, référence `ADV-CLW-…`, `sellerAdvanceReclaimedAt`), puis l'acheteur est remboursé en entier. La commission n'étant pas encore en trésorerie, rien d'autre à annuler.
  - Portefeuille vendeur insuffisant (`refund-due.ts`, migration `20261212160000_shipdeal_refund_due`) :
    - annulation vendeur, indisponible ou annulation acceptée : l'annulation est enregistrée (unités et remise demandée libérées). Le remboursement de l'acheteur est mis en attente : `refundDueAt`, `refundDueDeadline` = maintenant + `SHIPDEAL_REFUND_DUE_DAYS` (7 jours par défaut, de 1 à 60). Avis `refundPending` à l'acheteur, `refundDue` au vendeur. La route renvoie `refundDue: { missingCents, deadline }`.
    - pendant le délai : retraits (`/api/wallet/withdraw`) et transferts (`/api/wallet/transfer`) refusés (`409 REFUND_DUE`). Nouvelles précommandes refusées, à la création comme au paiement (`409 REFUND_DUE`).
    - relance `runRefundDueJob` : worker `scripts/notify-worker.mts` toutes les 5 min, `/api/notify/tick`, et ouverture du tableau de bord vendeur. Dès que le portefeuille couvre l'avance : reprise, remboursement intégral, étape `REFUNDED`.
    - délai dépassé : boutiques du vendeur suspendues (`isActive = false`, `suspendedReason = PREORDER_REFUND_OVERDUE`, une seule fois par précommande, `refundDueSuspendedAt`). Avis `sellerSuspended` et `refundOverdue`. Réactivation automatique quand plus aucun remboursement n'est en retard (avis `shopReactivated`).
    - commande de remise annulée (circuit commande) : la reprise reste refusée (`409 SELLER_FUNDS_INSUFFICIENT`). La commande reste active et le colis peut encore être remis.
    - le délai de 7 jours est écrit dans les CGU (art. 15.9), la politique vendeur, le guide, le lexique et l'assistant : changer `SHIPDEAL_REFUND_DUE_DAYS` impose de corriger ces textes.
  - Précommandes payées avant cette règle (`sellerAdvancedAt` nul) : ancien circuit, argent en attente puis versé à la remise.
  - Cette avance n'est pas un séquestre réglementé et ne doit pas être présentée comme tel.
- **Livraison** : les frais sont calculés par `quoteShipping` quand le colis est prêt, présentés à l'acheteur, puis débités **à part** (`kind = DELIVERY`) s'il accepte. Le produit n'est jamais facturé une deuxième fois.
- **Annulation ou indisponibilité** : remboursement tracé dans le portefeuille, avec `refundedAt`, `refundedCents` et l'événement `REFUNDED`.

## 5. Migration `20261212120000_shipdeal_preorder`

### Contenu

Elle ne fait **que des ajouts** :
- 9 enums ;
- 19 valeurs ajoutées à `ShipDealEventType` ;
- des colonnes avec valeur par défaut sur `order`, `ship_deal`, `ship_deal_payment` et `shop` ;
- 5 nouvelles tables ;
- des index et des contraintes `CHECK`.

Aucune colonne existante n'est modifiée ni supprimée.

Elle reprend aussi des données existantes :
- `order.quantity` est rempli depuis l'offre ShipDeal liée, ou depuis les métadonnées du paiement (`wallet_transaction.metadata.quantity`) ;
- `ship_deal_payment.currency` reçoit la monnaie de l'offre.

### Vérifications faites (12/12/2026)

Sur une copie temporaire de la base locale (PostgreSQL 16, 3 079 commandes) :

- `prisma migrate deploy` : migration appliquée sans erreur.
- Aucun écart restant entre la base migrée et `schema.prisma`, sauf `platform_fee_settings.id SET DEFAULT`. Cet écart existait avant et ne fait pas partie de cette migration.
- Commandes existantes : toutes en `REAL_STOCK`. Offres existantes : toutes en `IN_STOCK`, sans étape. Aucune boutique activée.
- Reprise testée sur des données fictives : offre de 3 unités → `quantity = 3` ; panier de 4 unités → `quantity = 4` ; métadonnée non numérique ignorée sans erreur ; monnaie CDF reprise.
- Contraintes : les 10 cas interdits testés sont refusés par la base (sur-attribution, double réception, quantités négatives ou nulles, type de paiement inconnu, etc.).
- **Compatibilité avec l'ancien code** : le client Prisma d'avant la migration lit et écrit normalement sur la base migrée.
- `tsc` et `pnpm test:unit` passent.

### Mise en production

```bash
# 1. Sauvegarde (et vérifier qu'elle se restaure : pg_restore --list)
pg_dump -Fc -d "$DATABASE_URL" -f backups/before-shipdeal2-$(date +%F).dump

# 2. Déploiement habituel
pnpm install --frozen-lockfile
pnpm prisma migrate deploy
pnpm build
pm2 restart shipshop shipshop-notify
```

Tant que `SHIPDEAL_PREORDER_ENABLED` n'est pas défini, et qu'aucune boutique n'a `shipDealPreorderEnabled = true`, rien ne change pour les utilisateurs. La migration peut donc partir avant le code de la précommande.

### Retour arrière

L'ancien code fonctionne sur le nouveau schéma : il n'y a en général **rien à annuler**, il suffit de laisser l'option désactivée. Pour retirer complètement la migration, seulement si aucune précommande n'a été créée :

```sql
BEGIN;
DROP TABLE IF EXISTS "stock_movement", "ship_deal_fulfillment", "ship_deal_allocation",
  "ship_deal_receipt" CASCADE;
ALTER TABLE "ship_deal" DROP CONSTRAINT IF EXISTS "ship_deal_supplyId_fkey";
DROP TABLE IF EXISTS "ship_deal_supply" CASCADE;
ALTER TABLE "order" DROP CONSTRAINT IF EXISTS "order_quantity_positive",
  DROP COLUMN IF EXISTS "purchaseType", DROP COLUMN IF EXISTS "quantity";
ALTER TABLE "ship_deal" DROP CONSTRAINT IF EXISTS "ship_deal_allocated_qty_range",
  DROP COLUMN IF EXISTS "mode", DROP COLUMN IF EXISTS "stage", DROP COLUMN IF EXISTS "stageAt",
  DROP COLUMN IF EXISTS "optionColor", DROP COLUMN IF EXISTS "optionSize",
  DROP COLUMN IF EXISTS "allocatedQty", DROP COLUMN IF EXISTS "supplyId",
  DROP COLUMN IF EXISTS "estimatedReadyAt", DROP COLUMN IF EXISTS "delayedAt",
  DROP COLUMN IF EXISTS "delayReason", DROP COLUMN IF EXISTS "readyAt",
  DROP COLUMN IF EXISTS "readyNotifiedAt", DROP COLUMN IF EXISTS "completedAt",
  DROP COLUMN IF EXISTS "cancelRequestedAt", DROP COLUMN IF EXISTS "cancelReason",
  DROP COLUMN IF EXISTS "refundedAt", DROP COLUMN IF EXISTS "refundedCents";
ALTER TABLE "ship_deal_payment" DROP CONSTRAINT IF EXISTS "ship_deal_payment_kind_check",
  DROP COLUMN IF EXISTS "kind", DROP COLUMN IF EXISTS "currency",
  DROP COLUMN IF EXISTS "idempotencyKey", DROP COLUMN IF EXISTS "failureReason",
  DROP COLUMN IF EXISTS "refundedAt";
ALTER TABLE "shop" DROP COLUMN IF EXISTS "shipDealPreorderEnabled",
  DROP COLUMN IF EXISTS "shipDealAutoReady";
DROP TYPE IF EXISTS "PurchaseType", "ShipDealMode", "ShipDealStage", "ShipDealSupplyStatus",
  "ShipDealReceiptStatus", "ShipDealAllocationStatus", "ShipDealFulfillmentStatus",
  "StockPool", "StockMovementKind";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261212120000_shipdeal_preorder';
COMMIT;
```

PostgreSQL ne sait pas retirer une valeur d'un enum. Les valeurs ajoutées à `ShipDealEventType` restent donc en base. Elles sont sans effet sur l'ancien code.

## 6. Avancement (phases 3 à 8)

- **Phase 3 — backend : fait.** Création et paiement de la précommande, approvisionnement, réception, attribution, déclaration « prêt », retrait, livraison, remboursement, notifications avec `dedupeKey`. Code dans `src/lib/shipdeal-preorder/`, routes décrites dans `docs/shipdeal-api.md`.
  - Cette phase corrige aussi les bugs relevés à l'audit : survente possible en cas d'achats simultanés, remise en stock d'une seule unité au remboursement, échec de paiement ShipDeal non tracé, notification « payé » en double, `status` non validé dans `GET /api/shipdeals`.
  - Les attributions sont tracées dans `ship_deal_allocation`. Les types de mouvement `PREORDER_ALLOCATION` et `PREORDER_RELEASE` existent dans l'enum mais ne sont pas utilisés : `stock_movement` ne trace que le stock libre (`PREORDER_SURPLUS`, ventes, remboursements).
  - Test d'intégration : `pnpm test:shipdeal-preorder` (refuse une base qui n'est pas une base de test). 32 scénarios passés le 12/12/2026.
- **Phases 4 et 5 — web : fait.**
  - Vendeur : onglet « Précommandes » de `/shops/shipdeals` (`?tab=preorders`, lien des notifications vendeur). On y trouve les alertes, le filtre par étape, les besoins par produit et variante, les lots (réception, contrôle, attribution, versement au stock, désattribution), « marquer prêt » en groupe, le devis de livraison, les annulations et le réglage « prêt automatique ». Composants : `src/components/shipdeal/`.
  - Acheteur : `/deal/<token>` (paiement de la précommande, puis suivi : étapes, date estimée, retard, retrait ou livraison, frais, demande d'annulation) et l'onglet « Précommandes » de `/orders`.
  - Le web n'a pas d'écran de création d'offre ShipDeal : les offres se créent depuis une conversation dans l'app mobile.
- Phases 4 et 5 — mobile : nouvel écran vendeur et onglet ShipDeal dans « Mes achats » (dépôt ShipShop).
- Phases 6 à 8 — vérification du retrait et de la livraison, tests de bout en bout, déploiement progressif sur des boutiques pilotes.
