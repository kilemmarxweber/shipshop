# Audit — Supervision administrative des sociétés de livraison

Audit du 26/12/2026, branche `master` du site et code de l'app mobile.

**Méthode et limites.** Lecture du code uniquement : aucun écran ouvert, aucune requête lancée, aucun test exécuté, base de production non consultée. « Fonctionnelle » signifie donc « présente et cohérente dans le code ». Aucun code, aucune migration et aucune donnée n'ont été modifiés.

## Verdict

L'administration Kuetu Shop peut **suspendre** un partenaire ou un livreur, **changer de livreur** et **traiter les colis perdus**. Elle **ne peut pas superviser** les engagements de délai : pas de taux de ponctualité, pas d'alerte de retard à l'équipe, pas de plainte client pendant la livraison, pas de dossier unique, pas d'avertissements.

### Cinq problèmes à traiter en premier

1. **Le client ne peut rien signaler avant la remise.** Retard, colis non reçu, livreur injoignable : refusé. Le signalement n'est ouvert que 48 h après une remise confirmée ([issues/route.ts](../src/app/api/orders/[id]/issues/route.ts)).
2. **Les incidents livreur ne se ferment jamais.** `DeliveryIncident` est créé avec `status: OPEN` et aucun code ne le met à jour. Aucun écran d'administration ne les liste.
3. **Un retard n'alerte ni Kuetu Shop ni la société.** Il n'est détecté que si le téléphone du livreur envoie sa position. Un livreur silencieux ne déclenche rien ([service.ts](../src/lib/delivery/service.ts), fin de `evaluateOrderPosition`).
4. **Les délais annoncés ne sont pas conservés.** `etaAt` est écrasée à chaque position GPS et à chaque réaffectation. Seule `etaPromisedAt` (au départ) reste, sans motif ni historique. La première heure annoncée au client est perdue.
5. **Les statistiques effacent les courses abandonnées.** Elles suivent le livreur *actuel* de la commande. Une course refusée, retirée ou réaffectée ne compte plus contre le premier livreur ni sa société.

## 1. Tableau de bord des partenaires

Existant : `GET /api/partners/[id]/performance` (période), [company-wallet.tsx](../src/components/wallet/company-wallet.tsx), `companyPerformance` dans [read.ts](../src/lib/company-wallet/read.ts), `deliveryActivity` dans [queries.ts](../src/lib/people/queries.ts).

| Indicateur | État | Constat |
|---|---|---|
| Courses totales, terminées, en cours, annulées, échouées | Partielle | Comptées par `Order.status`, par société et livreur |
| Attribuées / acceptées / récupérées / livrées | Partielle | Les dates existent sur `Order`, aucun compteur |
| Pourcentage dans les délais | Absente | `deliveredAt` n'est jamais comparé à une échéance |
| Retard moyen, retards importants | Absente | |
| Durée moyenne | Partielle | Acceptation → livraison, 200 dernières courses au plus |
| « Taux de réussite » | Partielle | Livrées / (livrées + échouées) : ignore abandons et refus |
| Courses refusées, abandonnées, non prises en charge | Partielle | Tracées dans `MissionAssignment.endReason`, jamais agrégées |
| Récupérées non livrées | Absente | Calculable (`courierPickedUpAt` sans `deliveredAt`) |
| Pertes et dommages | Fonctionnelle | `LossClaim`, `GET /api/admin/losses` |
| Incidents | Partielle | Un nombre et les 10 derniers par livreur |
| Plaintes et plaintes non résolues | Absente | `OrderIssue` n'est pas rattaché à une société |
| Annulations et réaffectations | Partielle | Annulations comptées, réaffectations non |
| Par ville ou zone | Absente | |
| Envois entre villes | Partielle | Statistiques séparées (`/api/admin/shipments/stats`) |

**Dénominateurs.** La période filtre sur la date de remise pour les courses livrées et sur la date de commande pour les autres : les deux populations diffèrent. Un livreur qui change de société emporte son historique avec lui.

**Correction.** Calculer les indicateurs depuis les affectations (`MissionAssignment`, à étendre aux commandes hors mission) en y figeant `companyId`. Définir une fois pour toutes : annulée, refusée, abandonnée, en retard, livrée.

## 2. Délais après récupération

| Donnée | État | Champ ou constat |
|---|---|---|
| Heure d'affectation | Partielle | `MissionAssignment.startedAt` ; sinon un `DeliveryEvent` |
| Heure d'acceptation | **Défectueuse** | `courierAcceptedAt` n'est pas remis à zéro par [assign-courier](../src/app/api/orders/[id]/assign-courier/route.ts) : le nouveau livreur hérite de l'heure de l'ancien |
| Heure de récupération | Fonctionnelle | `courierPickedUpAt`, scan d'étiquette obligatoire |
| Heure estimée communiquée | Partielle | `etaAt` écrasée, `etaPromisedAt` posée au départ seulement |
| Heure limite de livraison | Absente | Aucun champ |
| Heure réelle et confirmation | Fonctionnelle | `deliveredAt`, scan du QR ou code client |
| Imputation du retard | Absente | Ni cause ni responsable |
| Historique des ETA avec motif | Absente | |
| Protection contre la modification rétroactive | Partielle | Aucune API ne permet à un partenaire d'écrire une ETA, mais elle est recalculée et `etaPromisedAt` est effacée lors d'une relivraison ([last-mile.ts](../src/lib/shipments/last-mile.ts)) |

**Correction.** Ajouter une échéance figée au paiement et un journal des ETA en ajout seul (valeur, source, motif, auteur).

## 3. Plaintes clients

| Motif à signaler | État |
|---|---|
| Retard, absence de progression, délai non respecté | Absente |
| Colis perdu ou endommagé | Partielle : déclaré par la **société** seulement (`declareLoss`) ; après remise, le client passe par `OrderIssue` |
| Mauvais comportement du livreur | Absente |
| « Marqué livré » mais non reçu | Partielle : protégé par le scan QR, mais aucun signalement dédié |
| Abandon ou refus injustifié | Absente |

- `OrderIssue` porte sur l'article (taille, couleur, défaut, mauvais produit, autre). Il est géré sur [admin/issues](../src/app/shops/admin/issues/page.tsx) (web ; rien trouvé dans l'app côté équipe).
- **Statuts demandés : absents.** Existants : `OPEN`, `SELLER_REPLIED`, `CHANGE_CONFIRMED`, `RESOLVED`, `REJECTED`. Manquent « partenaire sollicité » et « intervention en cours ».
- **Dossier complet : absent.** Les éléments existent séparément : `DeliveryEvent`, `DeliveryProof`, `DeliveryIncident`, `DeliveryLocation` (effacée après 30 jours par défaut), `DeliveryMessage`, `MissionAssignment`.
- **Messages : l'administration n'y a pas accès.** La discussion de livraison n'admet que client, livreur et société ([chat.ts](../src/lib/delivery/chat.ts)). Le suivi sur carte est ouvert à l'administration.

**Correction.** Un modèle de plainte lié à commande, mission, société et livreur, ouvert dès le paiement, avec les six statuts demandés, et une page dossier qui rassemble la chronologie. Prévoir la conservation des positions GPS d'une commande contestée.

## 4. Interventions de l'administration

| Pouvoir | État | Constat |
|---|---|---|
| Demander une explication à une société | Absente | Coordonnées affichées seulement |
| Exiger un plan de résolution | Absente | |
| Réaffecter dans la même société, avant collecte | Fonctionnelle | `assign-courier`, missions |
| Réaffecter vers une autre société | Partielle | `assign-courier` refuse si la course est facturée à une société. Les missions l'acceptent ([mission-actions.ts](../src/lib/delivery/mission-actions.ts)) mais `deliveryCompanyId` n'est pas mis à jour après collecte |
| Réaffecter après collecte | Partielle | Voir ci-dessous |
| Suspendre un partenaire | Fonctionnelle | `POST /api/partners/[id]`, motif, plus de nouvelles affectations |
| Bloquer un livreur | Fonctionnelle | [partners.ts](../src/lib/people/partners.ts) |
| Autorisations par rôle | Partielle | Un seul niveau « équipe Kuetu Shop » sur ces routes |
| Suivre la nouvelle affectation | Partielle | Suivi de la commande, pas de file des interventions |

Les courses déjà confiées à un partenaire suspendu restent chez lui : rien ne les signale.

**Colis déjà récupéré.** La règle demandée est en grande partie respectée : le colis reste sous la responsabilité du premier livreur jusqu'à ce que le second **scanne l'étiquette et confirme** (`takeOver`, [parcel-label.ts](../src/lib/delivery/parcel-label.ts)). Manquent : la confirmation de remise par le premier livreur, photo et position au transfert, une preuve dans `DeliveryProof`, l'alerte si le scan n'a jamais lieu, et le cas des courses hors mission.

**Traçabilité.** Le motif est obligatoire sur les actions de mission, absent sur `assign-courier`. L'ancien et le nouveau livreur ne figurent que dans une note en texte. Les suspensions sont écrites dans `SecurityEvent` en « au mieux » : une erreur d'écriture est ignorée. Les notifications envoyées ne sont pas rattachées à l'intervention.

**Correction.** Un journal d'intervention structuré (administrateur, date, motif, ancien, nouveau, notifications), écrit dans la même transaction que l'action.

## 5. Respect des CGU partenaires

| Manquement | État |
|---|---|
| Refus et abandon répétés | Partielle : refus tracés par mission, sans compteur |
| Retards répétés | Absente |
| Fausses déclarations | Partielle : empêchées par scan et position, tentatives non journalisées |
| Absence de preuve de remise | Partielle : scan obligatoire ; photo facultative |
| Procédure de retour | Partielle : retour confirmé par la boutique, non-respect non détecté |
| Perte ou dommage | Fonctionnelle : débit, pénalité, suspension si impayé ([loss.ts](../src/lib/delivery/loss.ts)) |
| Avertissements, sanctions, contestations | Absente : seuls `suspendedAt`, `endedAt` et un `statusReason` écrasé à la réactivation |

**CGU.** Dans [content.ts](../src/lib/legal/content.ts), je n'ai trouvé que des mentions générales des « partenaires logistiques autorisés ». Aucun engagement de délai ni barème de sanctions : sans ce texte, les sanctions n'ont pas de base écrite dans l'application. L'existence d'un contrat hors application est **non vérifiable**.

## 6. Notifications et escalade

| Destinataire | État | Constat |
|---|---|---|
| Administration : course en retard | Absente | |
| Partenaire : explication demandée | Absente | |
| Partenaire : étapes, échec, incident | Fonctionnelle | `notifyPartner` |
| Client : délai changé | Partielle | 2 alertes au plus (+15 et +30 min), après le départ, si GPS actif et à plus de 300 m |
| Client : réaffectation | Partielle | Prévenu avant collecte et au scan du transfert |
| Nouveau livreur | Fonctionnelle | `notifyCourierJob` |
| Équipe : plainte sans réponse | Absente | |
| Alertes de retard réglables | Absente | Seuils écrits dans le code |
| Pas de doublons | Fonctionnelle | Clés de déduplication |

**Correction.** Ajouter au [worker](../scripts/notify-worker.mts) une tâche qui compare les échéances à l'heure courante, sans dépendre du GPS, et prévient l'équipe et la société.

## 7. Audit technique

**Écrans existants (web).** [Zones, livreurs et missions](../src/app/shops/admin/delivery/page.tsx), [soucis après remise](../src/app/shops/admin/issues/page.tsx), [colis perdus](../src/app/shops/admin/losses/page.tsx), espace partenaire `app/partner/[id]` (aussi ouvert à l'équipe).

**Écrans existants (app).** Fiche partenaire et livreur (`app/shops/users/`), envois entre villes, statistiques d'envois. Je n'ai trouvé ni écran équipe pour les soucis après remise ni pour les colis perdus.

**Modèles.** `CourierCompany`, `Courier`, `CourierCompanyMember`, `CourierCompanyEntry`, `CompanyDeliveryRate`, `Order`, `DeliveryMission`, `MissionAssignment`, `MissionOffer`, `ParcelLabel`, `DeliveryEvent`, `DeliveryProof`, `DeliveryIncident`, `DeliveryLocation`, `DeliveryMessage`, `LossClaim`, `OrderIssue`.

**APIs.** `/api/partners/**`, `/api/missions/**`, `/api/orders/[id]/assign-courier`, `/api/orders/[id]/events`, `/api/courier/**`, `/api/admin/{courier-companies,losses,order-issues,shipments/stats}`.

**Tâches périodiques.** Recherche de livreur, cession de course après délai sans retrait, colis perdus ([tick](../src/app/api/notify/tick/route.ts)). Leur exécution en production est **non vérifiable** depuis le code.

**Argent.** Gains et débits des sociétés tracés (`CourierCompanyEntry`, `LossClaim`). Le versement après un transfert entre sociétés n'a **pas été vérifié** ; à contrôler avant d'autoriser ce transfert.

## Ordre de correction proposé

| Lot | Contenu | Migration |
|---|---|---|
| 1 | Corriger `courierAcceptedAt` ; fermer et lister les incidents ; alerte de retard à l'équipe et à la société | Aucune a priori |
| 2 | Échéance figée, journal des ETA, affectations pour toutes les courses, journal d'intervention | Oui |
| 3 | Plaintes client avec statuts et dossier unique, accès de l'administration aux messages | Oui |
| 4 | Tableau de bord par société, ville et livreur | Selon lot 2 |
| 5 | Avertissements, sanctions, contestations, demandes d'explication, engagements dans les CGU | Oui |
| 6 | Transfert renforcé après collecte | Faible |

Les lots 2 à 5 changent ce que l'on enregistre sur les personnes (messages lus par l'administration, positions conservées, sanctions) : la politique de confidentialité et les CGU devront le dire.

Les lots 1 à 6 ont été autorisés puis réalisés le 26/12/2026 (voir ci-dessous). Les sections précédentes décrivent l'état **avant** ces travaux.

## Mise en œuvre des lots 1 à 6

Réalisée en local le 26/12/2026. **Rien n'est validé dans Git, poussé ni déployé. La migration `20261226100000_delivery_supervision` n'est pas appliquée en production.**

| Lot | Réalisé |
|---|---|
| 1 | Acceptation remise à zéro au changement de livreur ; incidents listés et clos ; alertes de retard (équipe, société, client) sans dépendre du GPS |
| 2 | Échéance figée, historique des heures annoncées et des affectations, journal d'intervention |
| 3 | Plainte client (site et app) à six statuts, dossier unique avec messages, escalade sans réponse |
| 4 | Tableau de bord par société, ville, commune et livreur, sur `/shops/admin/supervision` |
| 5 | Demandes d'explication et de plan, avertissements, réponses et contestations ; [projet de CGU](projet-cgu-engagements-livraison.md) à valider |
| 6 | Preuve de reprise (position, date, livreurs), ancien livreur prévenu, alerte si le scan n'a pas lieu |

**Vérifié** (base locale temporaire) : `scripts/test-supervision-api.ts` (10 vérifications), tests de cession, de retour et de colis perdus, tests unitaires, TypeScript et lint sur les fichiers touchés, parcours Playwright sur le site (client, équipe, société) et sur l'app web (signalement client).

**Non fait ou non vérifié**
- Écrans équipe et société : sur le web seulement. L'app mobile n'a que le signalement client, non essayé sur un vrai téléphone.
- Pas de cause de retard saisie ni imputée : l'historique dit seulement « première annonce », « changement de livreur » ou « recalcul ».
- Réaffectation vers une autre société : inchangée. La facturation (`deliveryCompanyId`) après collecte reste à contrôler.
- Reprise d'un colis : l'ancien livreur est prévenu mais ne confirme pas la remise ; pas de photo ; courses hors mission non couvertes.
- Courses antérieures : pas d'échéance, seul le livreur actuel est connu.
- Motif facultatif sur `assign-courier` (l'app ne l'envoie pas).
- Les courses déjà confiées à une société suspendue ne sont pas signalées à part.
- Les alertes de retard supposent que `notify-worker` ou `/api/notify/tick` tourne en production.
