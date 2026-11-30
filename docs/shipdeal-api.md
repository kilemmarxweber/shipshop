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

## Pages

- Paiement web : `/deal/[token]`
- Historique vendeur : `/shops/shipdeals`
