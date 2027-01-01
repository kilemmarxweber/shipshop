# Plusieurs livreurs pour une commande : audit et plan

Audit fait le 2026-12-24 ; étapes 0 à 4 codées le même jour (section 12). Les sections 1 à 3 décrivent l'état **avant** ce travail.

## 1. Ce qui existe et sera réutilisé

| Besoin | Existant |
|---|---|
| Commande principale, facture | `Checkout`, `/api/checkouts/[id]` |
| Sous-commandes | `ShopHandover` + `Order` (une ligne par unité) |
| Colis et scans | `ParcelLabel` (avec `groupId`), scan transactionnel, anti-double retrait |
| Tournée (un livreur, un frais) | `Order.roundId`, `lib/delivery/round.ts` |
| Cloisonnement livreur | Il ne voit et ne scanne que ses courses (`NOT_YOUR_PARCEL`) |
| QR du client | Plusieurs livreurs peuvent le scanner, chacun ne valide que ses articles |
| QR de collecte | Un par livreur, scanné par la boutique |
| Affectation | `courier-match`, grilles `CompanyDeliveryRate`, relance automatique |
| Trajets réels | `lib/delivery/route.ts` (OSRM), repli à vol d'oiseau. Utilisé pour le suivi, pas pour le prix |
| Entre villes | `Shipment`, devis après pesée, partenaire d'arrivée |
| Incidents | `DeliveryEvent`, `DeliveryIncident`, échec et retour, réaffectation avant retrait |

## 2. Manques

1. Pas de mission : ni identifiant, ni statut, ni coût, ni historique propre.
2. Dans une même ville, un seul livreur quelle que soit la distance. Aucune séparation.
3. Ni véhicule ni capacité sur la fiche livreur.
4. Pas de refus de mission, pas de colis manquant, pas de transfert après retrait.
5. Historique des réaffectations en texte libre.
6. Le panier n'affiche qu'un total de transport.
7. Pas de page de suivi globale avec les missions ; pas de facture client sur le web.
8. Entre villes : deux boutiques d'une même ville donnent deux expéditions, deux paiements et deux livraisons d'arrivée. La même étape est facturée deux fois.

## 3. Défauts à corriger d'abord

- **Devise.** Les tarifs en centimes USD sont ajoutés tels quels aux prix en CDF ou KW : livraison très sous-facturée.
- **Commande « terminée » à tort.** `checkoutProgress` écarte les articles en échec (`FAILED`, qu'une boutique peut poser). La commande peut s'afficher terminée alors qu'un article n'est ni livré ni remboursé.

## 4. Modèles (ajouts seulement)

- `DeliveryMission` : `checkoutId`, `courierId?`, `companyId?`, frais, distance, durée estimée, arrêts ordonnés (JSON), acceptation, clôture. `Order.roundId` devient le lien vers la mission. L'avancement se calcule depuis les commandes et les colis, sans double saisie.
- `MissionAssignment` : `missionId`, `courierId`, début, fin, motif (réaffectation, refus, panne), auteur.
- `Courier` : `vehicleType?`, `maxWeightGrams?`.

Les commandes sans mission gardent le parcours actuel.

## 5. Affectation

1. Les boutiques hors de la ville du client suivent le parcours entre villes.
2. Dans la ville, Kuetu Shop compare les découpages possibles (tous jusqu'à 5 boutiques) avec les distances et durées routières.
3. Il écarte ceux sans livreur disponible, hors zone ou dépassant la capacité (poids connu seulement).
4. Il prend le moins cher, et sépare aussi quand la tournée unique retarde trop le client par rapport à des courses séparées. Ce retard admis est un réglage, pas une distance fixe.
5. Kuetu Shop peut fusionner, séparer et affecter à la main.

Cela remplace la règle « une ville = un livreur ».

OSRM est ici le serveur public de démonstration : pour la production, il faut un serveur à soi ou un service payant.

## 6. Frais et finances

- Un frais par mission, à la grille de la société du livreur, partagé entre ses boutiques. Total client = somme des missions.
- Avant paiement : nombre de missions, boutiques, trajets, coût de chacune, total à payer maintenant.
- Entre villes : estimation affichée avant paiement, montant ferme après pesée (comme aujourd'hui).
- Versements et commission : règles actuelles, au moment de la réception de chaque article.
- **À décider** : entre villes, le transport est versé en entier à la boutique, sans commission (`payTransportToShop`), car c’est elle qui remet le colis au transporteur et le paie. Le garder, ou payer le transporteur par Kuetu Shop ?

## 7. QR et autorisations

- Client : un seul QR, montré à chaque livreur.
- Boutique : scanne le QR personnel du livreur ; le livreur scanne chaque colis.

Un QR identique affiché dans toutes les boutiques et scanné par le livreur ne dirait pas au serveur dans quelle boutique il se trouve.

Changement de droits proposé : une boutique ne change le livreur que d'une mission ne contenant que ses articles. Les missions partagées sont gérées par Kuetu Shop ou la société de livraison.

## 8. Incidents

| Cas | Traitement |
|---|---|
| Indisponible, refus | Avant retrait : refus dans l'application, réaffectation automatique |
| Réaffectation | Ligne `MissionAssignment` |
| Collecte et livraison partielles | Déjà gérées par colis et par article |
| Retard | Alerte existante, affichée par mission |
| Colis manquant | Signalement par le livreur, boutique et Kuetu Shop prévenus |
| Transfert après retrait | Le nouveau livreur scanne le colis ; les deux noms restent |
| Échec | Parcours actuel (incident, retour) |

## 9. Étapes

0. Les deux défauts du point 3.
1. Missions, affectations, véhicule ; application livreur par mission, avec refus.
2. Découpage intelligent, détail au panier, affectation manuelle.
3. Page de suivi unique (application et web), colis manquant, transfert.
4. Entre villes : collecte commune au départ, une seule expédition, une seule livraison d'arrivée.

Chaque étape : migration additive, anciennes routes conservées, tests sur base temporaire.

## 10. Fichiers concernés

- API : `cart/checkout`, `shipping/round`, `checkouts/[id]`, `courier/*`, `orders/[id]/{assign-courier,events}`, `shipments/*`, nouveau `missions/*`.
- Logique : `lib/delivery/{round,service,reassign,courier-retry-job,parcel-label}`, `lib/courier-match`, `lib/checkout-record`, `lib/shipments/*`.
- Application : `CartScreen`, `CartInvoiceScreen`, `CourierScreen`, `ParcelScanScreen`, `SellerOrdersScreen`, espace partenaire.
- Web : panier, `courier-space`, `shops/orders`, partenaire, administration.

## 11. Risques

- Anciennes applications : elles ne montrent pas les missions.
- Courses en cours à la mise en ligne : parcours actuel.
- Le prix affiché peut changer si les disponibilités changent ; le paiement est alors refusé et recalculé.
- Poids des produits souvent absent : capacité peu fiable.
- Rien n'a été essayé sur un téléphone ni parcouru à la main dans un navigateur.

## 12. Ce qui a été fait

| Étape | Contenu |
|---|---|
| 0 | Frais de livraison convertis dans la devise de l'article ; un article `FAILED` n'est plus « terminé » |
| 1 | `DeliveryMission` + `MissionAssignment`, véhicule et charge maximale, missions et refus dans l'espace livreur |
| 2 | Découpage (`mission-plan`, `mission-partition`), détail au panier, affectation, séparation, fusion |
| 3 | Suivi (`/orders/checkout/[id]`, web et application), colis manquant, transfert par scan |
| 4 | Collecte entre boutiques d'une même ville, une seule expédition, une seule livraison d'arrivée |

Décisions retenues : découpage le moins cher sauf retard trop long (`DELIVERY_MAX_DETOUR_MIN`, 30 min) ; si la société la mieux placée n'a plus de livreur libre, une autre prend la course à son tarif ; l'argent du transport entre villes reste versé à la boutique.

`Order.roundId` n'est plus écrit (colonne conservée). `lib/delivery/round.ts` et `/api/shipping/round` sont supprimés.

À prévoir avant la production : un serveur OSRM à soi (`OSRM_URL`), la migration `20261224130000_delivery_missions` (ajouts seulement).

**Tour de rôle entre sociétés** (`lib/delivery/fair-turn.ts`) : un livreur libre passe avant un occupé, puis celui dont la zone couvre le client ; parmi ceux à moins de `DELIVERY_FAIR_RADIUS_KM` (3 km) du plus proche, celui qui a eu le moins de courses sur 24 h, puis attendu le plus. Une société reçoit donc des courses à la hauteur de ses livreurs présents. La société annoncée à un client est retenue 15 min (`DeliveryQuoteHold`). Migration `20261224150000_delivery_fair_turn` (ajouts seulement).

Tests : `scripts/test-logistics.ts` (29 à 40 pour les missions et le tour de rôle), `mission-partition.test.ts`, `fair-turn.test.ts`.
