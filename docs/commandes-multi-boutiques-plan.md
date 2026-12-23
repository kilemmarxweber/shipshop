# Commandes multi-boutiques, QR unique et collecte multi-villes : audit et plan

Constats tirés de la lecture du code, le 2026-12-23. Étapes 1, 1 bis (tarifs), 2, 3, 4 et la tournée faites.

**Décisions validées :** deux QR séparés (remise au client, collecte au livreur) ; tarif de livraison fixé par la société de livraison et calculé automatiquement selon la distance.

## 0. État de départ

Des changements non commités existent dans `shop` et `ShipShop` :
- verrouillage des remises (codes réservés à l'acheteur, étiquette obligatoire, annulation bloquée) ;
- transport sur devis quand une route est fermée ;
- QR panier unique et facture panier (`/api/checkouts/[id]`, écran `orders/checkout/[id]`) ;
- d'autres modifications de `shop` antérieures à ce travail.

À commiter et tester sur téléphone avant de commencer.

## 1. Audit de l'existant

| Besoin | Aujourd'hui | Manque |
|---|---|---|
| Commande principale | Pas de modèle. Le lien est la référence du débit portefeuille `PAY:<panier>:<commande>` | Référence client, adresse et progression globales |
| Sous-commande boutique | `ShopHandover` : une par boutique et par paiement | Statut propre, livreur ou mission |
| Ligne | `Order` : **une par unité** achetée au panier | |
| Idempotence | Paiement panier protégé par clé d'idempotence | Rien |
| Isolation des boutiques | Listes filtrées par `shopId`, scan limité à sa boutique | Rien |
| QR unique | QR panier (code dérivé côté serveur) pour la remise à l'acheteur | Collecte par le livreur |
| Mission de collecte | Absente. Livreur affecté commande par commande | Mission, arrêts, réaffectation par arrêt |
| Colis | `ParcelLabel` : une étiquette par `Order`, donc par unité | Colis multi-lignes, consolidation, historique par colis |
| Interurbain | `Shipment` + `ShipmentQuote` par boutique : pesée, devis, transporteur, partenaire, livreur d'arrivée | Collecte par livreur au départ ; consolidation entre boutiques |
| Facture | Reçu par commande (`lib/receipt.ts`) et facture panier | Remises détaillées, cargo payé après pesée |
| Finances | Séquestre, commission et remboursement par `Order` | Rien d'essentiel |

### Défaut corrigé (étape 1)
Au panier, les articles suivants d'une même boutique n'avaient ni zone ni livreur, et sans position GPS la relance ne les rattrapait pas. Ils reprennent maintenant ceux du premier article (`lib/checkout.ts`, scénario 23 de `scripts/test-logistics.ts`). Les commandes déjà passées ne sont pas modifiées.

## 2. Fonctionnement du QR

**Contradiction à trancher.** Le QR actuel du client est la preuve qu'il est présent à la remise. S'il sert aussi à collecter en boutique, boutiques et livreur le détiennent, et peuvent valider une remise sans le client.

Proposition : une commande, deux usages séparés.
- **QR de remise** (client, existant) : montré en boutique pour un retrait, ou au livreur à la porte. Le client n'a que celui-là.
- **QR de collecte** (mission) : affiché dans l'application du livreur, identique pour tous ses arrêts. Chaque boutique le scanne avec son compte.

Au scan d'une collecte, en une transaction, le serveur vérifie : la signature du QR, la boutique du compte, l'affectation du livreur à cet arrêt, les colis prêts et leurs quantités. La boutique coche ce qu'elle remet, le livreur confirme dans l'application. Seuls ces colis passent à « récupéré ». Un second scan du même colis est refusé. Aucun QR ne contient de donnée personnelle.

> Étape 3 : `CollectionMission` et `MissionStop` ci-dessous n'ont pas été nécessaires.

> Étape 4 : `Parcel`, `ParcelItem` et `ParcelEvent` ci-dessous n'ont pas été nécessaires.

## 3. Modèles (ajouts seulement)

- `Checkout` (commande principale) : `id` (le `c_…` actuel), `reference` unique, `buyerId`, adresse, ville de destination. Totaux et progression calculés, pas stockés.
- `ShopHandover` (sous-commande, réutilisé) : `checkoutId?`, `missionStopId?`.
- `Order` : `checkoutId?`.
- `CollectionMission` : `checkoutId`, `courierId`, `status`. Plusieurs missions possibles par commande.
- `MissionStop` : `missionId`, `handoverId`, rang, statut.
- `Parcel` : `checkoutId`, `handoverId`, destination, livreur, statut, `consolidatedIntoId?`.
- `ParcelItem` : `parcelId`, `orderId`, `quantity` (unique sur la paire).
- `ParcelEvent` : journal en ajout seul (scan, transfert, consolidation, réaffectation).

`ParcelLabel` reste tel quel pour les commandes existantes. `Shipment` reste le transport interurbain. Aucun nouveau modèle de facture, de sous-commande ou de portefeuille.

## 4. Règles financières (inchangées sauf mention)

- Un débit client, un séquestre par `Order`.
- Chaque boutique est payée à la confirmation de réception de ses lignes, commission calculée sur ses seules lignes (`saleFeeBps` figé).
- Frais de livraison : comptés à part, versés au livreur ou à sa société (`releaseShippingToCourier`).
- Cargo interurbain : devis accepté et payé après pesée, comme aujourd'hui.
- Annulation et remboursement : par ligne ou par sous-commande. Interdits quand le livreur a le colis.
- Portefeuille : aucune modification.

**Tarif (fait).** Au moment de l'achat (`lib/shipping.ts`) :
1. la boutique a un livreur à elle, disponible dans la ville : son tarif (sinon celui de la zone), et le transport lui revient ;
2. sinon : ShipShop choisit la société du livreur le mieux placé (libre, proche, dans la zone) parmi celles qui ont une grille (`CompanyDeliveryRate`), et applique son tarif. Si elle n'a plus personne, la relance en prend une autre sans changer le prix ;
3. aucune société avec grille : tarif de zone.

ShipShop prélève le même pourcentage dans tous les cas (`shippingFeeBps`). La grille se saisit dans l'espace de la société, onglet « Tarifs ». Les précommandes ShipDeal gardent le prix figé à la création de l'offre et n'imposent pas la société.

**Tournée (décidée et faite).** Dès deux boutiques d'une même ville dans un panier (hors boutiques qui livrent elles-mêmes) : un seul livreur et un seul frais, calculé sur le trajet boutique 1 → boutique 2 → client (`lib/delivery/round.ts`, `Order.roundId`).
- Frais partagé à parts égales ; une boutique qui annule fait rembourser sa part, le livreur touche les parts restantes.
- Jamais plus cher que la somme des livraisons séparées.
- Si le prix monte entre l'affichage et le paiement, rien n'est débité (`expectedShippingCents`).
- Changer le livreur d'une commande change toute la tournée ; un livreur de boutique ne prend que la sienne.

**Défaut existant, non corrigé :** les tarifs sont en centimes USD mais sont ajoutés tels quels au prix des articles en CDF ou KW : la livraison y est très sous-facturée.

**Commande principale (faite).** `Checkout` porte la référence `CMD-XXXX-XXXX` ; son identifiant est le numéro de paiement. Créée par le paiement panier ; les achats directs (hors panier) n'en ont pas. Reprise des anciens achats : `scripts/backfill-checkouts.ts` (à blanc sans `--apply`).

## 5. Fichiers concernés

API (`shop/src`) :
- `app/api/cart/checkout`, `lib/checkout.ts`, `lib/shop-handover.ts` : création de `Checkout`, correction du défaut ci-dessus.
- `app/api/orders/confirm-handover`, `lib/cart-handover.ts` : scan de remise.
- `lib/delivery/{service,parcel-label,reassign,stages}.ts`, `lib/courier-match.ts`, `courier-retry-job.ts` : missions et colis.
- `lib/shipments/*` : rattacher les colis à l'expédition.
- `app/api/checkouts/[id]`, `app/api/courier/*` : vues globales et mission.
- Nouveau : `lib/missions/*`, `api/missions/*`.

Mobile (`ShipShop`) : `courier/CourierScreen`, `courier/ParcelScanScreen`, `seller/SellerOrdersScreen`, `seller/HandoverSteps`, `orders/CartInvoiceScreen`, `orders/OrderScreen`, `src/handover.ts`.

Web : `components/courier/*`, `app/shops/orders`, `app/orders/[id]`.

## 6. Plan de migration

1. ✅ Corriger le défaut de livraison du panier, avec un test.
1 bis. ✅ Tarifs des sociétés de livraison.
2. ✅ `Checkout` + `checkoutId` nullables. Script de reprise depuis les références du portefeuille, à blanc d'abord. Exécution en production sur votre accord seulement.
3. ✅ Collecte multi-boutiques, sans nouvelle table : la tournée se déduit des courses du livreur (`lib/collect.ts`). Il montre son QR de collecte, la boutique le vérifie (`/api/shops/collect`) et voit ses seuls colis, puis le livreur scanne chaque étiquette. Écrans : application seulement.
4. ✅ Colis à plusieurs articles : `ParcelLabel.groupId`, sans nouveau modèle. La boutique choisit les articles (même achat, même boutique, même livreur), un scan les retire tous, l'historique vient de `DeliveryEvent`. Non fait : regroupement enregistré entre boutiques (physique seulement), envois entre villes, choix du contenu sur le web. La boutique voit la fiche du livreur (photo, société, téléphone), à titre de vérification facultative.
5. Écrans et facture globale détaillée. **(prochaine)**

Chaque étape : migration additive, nouvelles routes à côté des anciennes, champs ajoutés sans en retirer, test sur base temporaire. Activation par réglage pour les missions.

## 7. Risques de régression

- Anciennes APK : elles ne connaissent ni le QR panier ni les missions. Les anciens QR doivent rester acceptés.
- Livreurs en course au moment de la mise en ligne : leurs commandes restent sur l'ancien parcours.
- Deux systèmes d'étiquettes pendant la transition (`ParcelLabel` et `Parcel`).
- Versement du transport : risque de double paiement si la mission et la commande le déclenchent toutes les deux.
- Reprise des `checkoutId` : les achats directs n'en ont pas et doivent continuer à fonctionner.
- Volume de scans : avec une unité par `Order`, sans colis regroupé, cinq articles donnent cinq étiquettes.
- Collecte dans une autre ville : un livreur n'est proposé que s'il en existe un sur place ; sinon le parcours actuel (la boutique remet au transporteur) doit rester.
