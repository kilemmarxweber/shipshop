# ShipDeal API

Négociation privée par acheteur. **Le prix catalogue (`Product.priceCents`) n’est jamais modifié.**

## Authentification

Toutes les routes exigent une session. La possession du lien `/deal/:token` **ne suffit pas** : l’acheteur connecté doit être `buyerUserId`.

## Endpoints

### `GET /api/shipdeals?role=seller|buyer&conversationId=&status=`

Liste les offres du compte.

### `POST /api/shipdeals`

Création vendeur.

```json
{
  "conversationId": "…",
  "productId": "…",
  "negotiatedCents": 8500,
  "quantity": 1,
  "shippingCents": 0,
  "note": "Remise fidélité",
  "expiresAt": "2026-12-01T12:00:00.000Z",
  "send": true
}
```

Règles : `0 ≤ negotiatedCents ≤ publicPriceCents`. Envoie un message `kind=SHIPDEAL` dans la conversation.

### `GET /api/shipdeals/:id`

Détail (acheteur, vendeur ou propriétaire boutique).

### `POST /api/shipdeals/:id/counter`

Contre-proposition acheteur ou nouvelle proposition vendeur.

### `POST /api/shipdeals/:id/reject`

### `POST /api/shipdeals/:id/cancel` (vendeur)

### `GET /api/shipdeals/token/:token`

Lecture offre pour paiement — **acheteur destinataire uniquement**.

### `POST /api/shipdeals/token/:token/checkout`

Paiement via le moteur existant (`purchaseProduct` + portefeuille), avec :

- `productCentsOverride` = prix négocié × quantité
- `skipShippingQuote` + `shippingCents` figés sur l’offre
- idempotence `CHECKOUT`
- transaction DB : statut `PAID` + `orderId` + stock

Le body client **ne peut pas** imposer un montant différent.

## Statuts

`DRAFT → PENDING → (COUNTERED) → ACCEPTED → PAID`  
Sorties : `REJECTED`, `EXPIRED`, `CANCELLED`.

## ShipDeal 2.0 — précommande (`mode: "PREORDER"`)

Le client paie un produit **pas encore en stock**. La boutique, forcément vérifiée, reçoit le **prix net (commission déduite) dès le paiement** pour préparer la commande. En cas d'annulation ou de produit indisponible, ce montant est repris sur son portefeuille, puis le client est remboursé en entier. Si le portefeuille du vendeur ne couvre pas la reprise, l'annulation est enregistrée et le remboursement attend (`refundDue` dans la réponse) : le vendeur a 7 jours (`SHIPDEAL_REFUND_DUE_DAYS`) pour recharger. D'ici là, ses retraits, transferts et nouvelles précommandes renvoient `409 REFUND_DUE`. Le remboursement se fait automatiquement dès que le portefeuille couvre l'avance ; passé le délai, les boutiques du vendeur sont suspendues jusqu'au remboursement. Aucune commande n'existe avant que le colis soit prêt et que le client choisisse retrait ou livraison. Détails : `docs/shipdeal-2.0-architecture.md` (§ 4 Argent).

### Activation

Les trois conditions sont nécessaires pour **créer ou payer** une précommande :

1. `SHIPDEAL_PREORDER_ENABLED=1` côté serveur ;
2. boutique vérifiée (KYC vendeur du propriétaire `APPROVED`) ;
3. `shop.shipDealPreorderEnabled = true` (boutique pilote).

Couper l'un d'eux bloque les **nouvelles** précommandes ; celles déjà payées continuent jusqu'à la remise. Les achats classiques ne dépendent jamais de ces réglages.

### Création et paiement

`POST /api/shipdeals` accepte en plus :

```json
{
  "mode": "PREORDER",
  "optionColor": "Noir",
  "optionSize": "42",
  "estimatedReadyAt": "2026-12-30T12:00:00.000Z"
}
```

- variante obligatoire si le produit a des couleurs / tailles (valeur du catalogue) ;
- `shippingCents` doit être 0 (la livraison est chiffrée plus tard) ;
- `estimatedReadyAt` dans le futur ; le stock libre n'est pas vérifié.

`POST /api/shipdeals/token/:token/checkout` sur une précommande : débit du portefeuille, `status = PAID`, `stage = SUPPLY_PENDING` (ou `SUPPLYING` si un lot ouvert existe), **aucune commande ni QR**. Réponse : `{ preorder: true, orderId: null, handoverId: null, … }`. Double paiement → 409 `ALREADY_PAID`, un seul débit (clé `shipdeal:<id>:product`).

`GET /api/shipdeals?mode=PREORDER|IN_STOCK` filtre par mode ; `status` inconnu → 400.

### Étapes (`stage`)

`SUPPLY_PENDING → SUPPLYING → PARTIALLY_RECEIVED → RECEIVED → READY → (DELIVERY_REQUESTED → DELIVERY_FEE_PENDING) → FULFILLMENT_SELECTED → COMPLETED`

Sorties : `CANCEL_REQUESTED`, `CANCELLED`, `UNAVAILABLE`, `REFUNDED`. Après paiement, `status` reste `PAID` : c'est `stage` qui fait foi. Une précommande est `READY` seulement quand **toutes** ses unités sont attribuées.

### `POST /api/shipdeals/:id/preorder` — actions sur une précommande

Body `{ action, … }`. Acheteur = `buyerUserId` ; vendeur = gestionnaire de la boutique.

| Action | Qui | Body | Effet |
|---|---|---|---|
| `pickup` | acheteur | `contactPhone` | `READY → FULFILLMENT_SELECTED`, commande `SHIPDEAL` + QR de retrait |
| `delivery` | acheteur | `contactPhone`, `address{city, commune?, quartier?, avenue?, parcelle?, lat?, lng?}` | demande de livraison, devis automatique si possible |
| `accept_fee` | acheteur | `fulfillmentId`, `expectedFeeCents` | débit des frais seuls, commande livraison ; frais modifiés entre-temps → 409 `FEE_CHANGED` |
| `withdraw_delivery` | acheteur | — | retour à `READY` |
| `request_cancel` | acheteur | `reason` | `CANCEL_REQUESTED` (avant remise) |
| `quote` | vendeur | `feeCents` | devis manuel (ou nouveau devis) |
| `ready` | vendeur | — | `RECEIVED → READY` |
| `unready` | vendeur | `reason` | `READY → RECEIVED` |
| `resolve_cancel` | vendeur | `accept`, `note?` | accepté → remboursement ; refusé → étape précédente |
| `cancel` | vendeur | `reason` | annulation + remboursement intégral |
| `unavailable` | vendeur | `reason` | `UNAVAILABLE` + remboursement intégral |

### Espace vendeur

- `GET /api/shipdeals/preorders?shopId=&stage=` : tableau de bord — `shops` (vérifiée, `canPreorder`, `preorderBlock`), `counts` par étape, `deals`, `needs` (besoins par produit + variante, unités attendues / reçues non attribuées / non couvertes), `supplies`, `attention` (retards, réceptions à contrôler, colis à déclarer prêts, livraisons à chiffrer, demandes d'annulation).
- `POST /api/shipdeals/preorders` :
  - `{ action: "ready", dealIds[], shopId? }` : colis prêts en groupe → `{ ready, skipped }` ;
  - `{ action: "settings", shopId, autoReady?, preorderEnabled? }` : `autoReady` par le vendeur ; `preorderEnabled` réservé au propriétaire de la plateforme (phase pilote), refusé si la boutique n'est pas vérifiée.

### Approvisionnements (lots)

- `GET /api/shipdeals/supplies?shopId=&all=1` : lots ouverts (`all=1` : + clôturés des 30 derniers jours).
- `POST /api/shipdeals/supplies` : `{ shopId, productId, optionColor?, optionSize?, expectedQty, supplierName?, supplierRef?, note?, estimatedAt?, status?: "PLANNED"|"ORDERED", dealIds? }`. Les précommandes en attente de la même variante y sont liées (FIFO par date de paiement).
- `POST /api/shipdeals/supplies/:id` avec `{ action, … }` :
  - `update` : `status` (`ORDERED`, `IN_TRANSIT`), `estimatedAt` + `delayReason` (notifie les clients du retard), `expectedQty`, fournisseur, `linkDealIds` ;
  - `cancel` : seulement si rien n'a été reçu ;
  - `receive` : `idempotencyKey` (obligatoire), `receivedQty`, `acceptedQty?`, `damagedQty?`, `missingQty?`, `note?`, `photos?`. Sans `acceptedQty` la réception reste `PENDING_CHECK` : **aucune attribution avant contrôle** ;
  - `verify` : `receiptId`, `acceptedQty`, `damagedQty?`, `missingQty?` → attribution FIFO ;
  - `allocate` : `dealIds?`, `maxUnits?` ;
  - `release_allocation` : `allocationId`, `reason` (correction) ;
  - `release_stock` : `quantity` — surplus versé au stock libre (`Product.quantity`), refusé tant que des précommandes attendent (`PREORDERS_WAITING`).

### Erreurs

`{ error, code }` : 400 validation, 401, 403/404 accès, 402 `INSUFFICIENT_FUNDS`, 409 conflit d'étape / opération déjà enregistrée (`ALREADY_PAID`, `FEE_CHANGED`, `INVALID_STAGE`, `VARIANT_MISMATCH`, `OVER_ALLOCATED`, `PREORDERS_WAITING`, `PREORDER_DISABLED`, `SHOP_NOT_VERIFIED`, `SELLER_FUNDS_INSUFFICIENT` (commande de remise : portefeuille vendeur insuffisant pour rendre l'avance), `REFUND_DUE` (avance à rendre en attente)…).

### Notifications

Cloche + push (catégorie `orders`), une seule fois par événement (`dedupeKey shipdeal:<id>:<type>:<destinataire>`) : paiement, nouvelle précommande, lot lancé, retard, réception partielle / complète, colis prêt, retrait, demande de livraison, frais, livraison payée, demande d'annulation (acceptée / refusée), remboursement, indisponible. Lien acheteur `/deal/<token>`, vendeur `/shops/shipdeals?tab=preorders`.

## Pages

- Paiement web : `/deal/[token]`
- Historique vendeur : `/shops/shipdeals` ; précommandes : `/shops/shipdeals?tab=preorders`
