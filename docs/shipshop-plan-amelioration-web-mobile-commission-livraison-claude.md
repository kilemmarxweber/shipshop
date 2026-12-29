# Kwetu Shop — Plan global d’amélioration Web et Mobile
## Rapport de test du 24 décembre 2026

**Périmètre :** site web, application mobile, API, base de données, espace vendeur, livreur et société de livraison.

## Règle financière prioritaire : commission uniquement côté boutique

La commission Kwetu Shop ne doit jamais être affichée au client acheteur, ni dans son interface, ni sur sa facture, son reçu, ses emails, ses notifications ou les réponses API qui lui sont destinées.

### Côté client
Afficher uniquement :
- prix des articles ;
- réductions éventuelles ;
- frais de livraison et de cargo ;
- total à payer ;
- montant payé et reçu.

Ne jamais afficher :
- le pourcentage de commission Kwetu Shop ;
- le montant prélevé au vendeur ;
- le montant net revenant au vendeur ;
- une ligne « Kwetu Shop » représentant la commission ;
- le partage de revenus entre la plateforme et la boutique.

### Côté boutique / vendeur
Dans l'espace privé vendeur et sur sa facture/relevé vendeur, afficher dès la confirmation de vente :
- montant brut de la vente ;
- taux et montant de commission Kwetu Shop ;
- autres frais ou ajustements éventuels ;
- montant net dû au vendeur ;
- état du règlement : en attente, disponible, payé, ajusté ou remboursé.

Exemple interne vendeur : vente 7,00 $, commission 5 % = 0,35 $, net vendeur = 6,65 $. Le client voit uniquement le prix de l'article : 7,00 $.

Le calcul doit être effectué côté serveur et historisé. Le net vendeur peut être visible dès la vente même si le règlement effectif reste en attente selon les règles financières. Ne pas se contenter de masquer la commission en CSS : les API, DTO, PDF, emails, exports et écrans mobiles destinés au client ne doivent pas exposer ces données.

---

# 1. Corrections prioritaires issues du test Web

## P0 — Commandes, paiements et statuts
1. Après scan QR en retrait, actualiser immédiatement commande, article et timeline ; masquer le QR devenu inutile et retirer « Prêt au retrait » / « À remettre ».
2. Afficher la commission uniquement dans la facture privée vendeur dès la vente, jamais dans la facture client.
3. Centraliser les statuts pour que fiche commande, « Mes commandes », suivi et espaces vendeur/livreur affichent le même état.
4. Unifier distance, ETA et prix de livraison entre paiement, commande, carte et suivi. En cas de recalcul, signaler qu'il s'agit d'une estimation actualisée.
5. Séparer débit client, commission vendeur, net vendeur et paiement effectif du vendeur.
6. Garantir l'idempotence des scans, paiements, règlements et notifications.

## P0 — Messagerie et notifications
1. Séparer les conversations humaines des événements automatiques (likes, favoris, promotions, alertes).
2. Ne plus créer de conversation/message de boîte de réception pour chaque like.
3. Afficher les likes dans un centre d'activité dédié, avec regroupement si nécessaire.
4. Corriger les compteurs lus/non lus entre en-tête et onglets.
5. Corriger les titres de conversation pour qu'ils correspondent au bon interlocuteur et au bon contenu.
6. Ne pas mélanger les notifications d'activité et les vrais messages acheteur-vendeur.

## P1 — Fiches produits et expérience d'achat
1. Conserver tailles, couleurs et variantes dans le panier, la commande, la facture et le reçu ; garder le choix visuellement sélectionné.
2. Traduire les codes techniques (`READY_FOR_PICKUP`, `AWAITING_CONFIRM`, `PICKED_UP`, `SUCCESS`, `PLATFORM_FEE`) en libellés compréhensibles.
3. Remplacer « Chip Shop » par « Kwetu Shop » partout, y compris emails et notifications.
4. Définir le pays et l'indicatif par défaut selon le pays de l'utilisateur ; proposer +243 par défaut en RDC tout en permettant le changement.
5. Prioriser les produits correspondant à la recherche avant événements, stories et contenus éditoriaux.
6. Afficher une miniature pour les articles qui n'ont qu'une vidéo, notamment panier, QR et suivi.
7. Permettre de payer un article sans obliger à payer tout le panier, en conservant les autres articles.
8. Empêcher l'achat de son propre article ou appliquer un avertissement et une règle métier explicite.
9. Déplacer les outils vendeur (promotion, ShopBoost, ShopCreator) dans une zone dédiée.
10. Ajouter les suggestions de communes et corriger le champ « Point de repère ».
11. Corriger le bouton flottant qui masque QR et total à payer.
12. Éviter l'affichage temporaire d'un état déconnecté pendant le chargement de session.
13. Corriger les pages 404 et leurs traductions.
14. Présélectionner la boutique principale du compte dans Publier, pas une boutique arbitraire.

---

# 2. Nouveau circuit sécurisé de livraison

## 2.1 Responsabilité après collecte
Dès que la boutique a remis le colis et que la collecte est confirmée par le scan et la validation serveur, le colis passe sous la responsabilité opérationnelle du livreur et de sa société.

Le livreur ne peut pas annuler seul une collecte confirmée, déclarer un retour comme effectué sans remise physique confirmée par la boutique, retirer le colis de sa mission sans transfert officiel, clôturer seul un incident de perte ou marquer le colis livré sans preuve conforme.

Le colis reste sous responsabilité du transporteur jusqu'à :
- une remise valide au client ;
- un transfert de responsabilité confirmé vers un autre livreur ;
- un retour autorisé et physiquement confirmé par la boutique ;
- une résolution d'incident validée par un rôle habilité.

## 2.2 Retour à la boutique
**Si le client signale un problème :**
- ouvrir une demande de résolution/retour ;
- enregistrer motif et justificatifs ;
- obtenir l'autorisation prévue par les règles de retour ;
- organiser le retour ;
- faire confirmer la réception physique par la boutique ;
- clôturer seulement après cette confirmation.

**Si le livreur veut retourner le colis sans problème signalé par le client :**
- bloquer le retour libre par défaut ;
- exiger un motif d'incident (boutique fermée, adresse inaccessible, colis endommagé, instruction officielle, etc.) ;
- exiger l'autorisation d'un rôle habilité ;
- notifier client, boutique et société ;
- exiger la confirmation physique de la boutique ;
- maintenir la responsabilité du livreur jusqu'au retour confirmé ou au transfert officiel.

Un simple bouton « Retour effectué » ne suffit jamais.

## 2.3 Perte ou dommage : prise en charge par la société
1. Le livreur ouvre un incident avec motif obligatoire, description et preuves disponibles.
2. La société de livraison et l'équipe habilitée Kwetu Shop sont alertées.
3. Le client est informé ; la commande n'est pas déclarée livrée.
4. La société de livraison prend en charge le remplacement selon ses engagements contractuels et les règles applicables.
5. Elle finance auprès de Kwetu Shop le rachat du même produit au prix de référence de la commande initiale, sous réserve de disponibilité et de validation du dossier.
6. Le vendeur prépare le remplacement.
7. Kwetu Shop organise une nouvelle livraison.
8. Le client ne paie pas une deuxième fois.
9. Si le produit est indisponible, ouvrir le processus alternatif autorisé : remboursement, produit équivalent accepté par le client ou autre résolution.
10. Conserver le colis initial comme « perdu » ou « endommagé », jamais comme livré.

Le remplacement utilise un dossier et des écritures financières distincts. Ne pas débiter une deuxième fois le client ni payer deux fois le vendeur pour la vente initiale. La responsabilité financière doit être traçable.

## 2.4 Cession de course après une heure sans collecte
Le délai d'une heure commence à l'affectation effective du livreur, pas à la création de la commande. La durée doit être configurable, avec une valeur initiale d'une heure.

Si le colis n'est pas récupéré au bout d'une heure :
1. notifier le livreur initial ;
2. lui proposer de céder la course ;
3. s'il accepte, rechercher des livreurs proches, disponibles, qualifiés et autorisés ;
4. envoyer une proposition au nouveau livreur avec zone, boutique, destination, trajet, rémunération et contraintes ;
5. transférer la mission uniquement après acceptation et validation atomique côté serveur ;
6. retirer les droits d'action de l'ancien livreur après transfert ;
7. notifier client, boutique, anciens/nouveaux livreurs et société ;
8. si personne n'accepte, maintenir la mission en attente et alerter la société.

Aucun double livreur ne doit pouvoir récupérer le même colis. Après collecte, le transfert est plus strict : confirmation de remise physique et transfert explicite de responsabilité obligatoires. Une simple modification de `courierId` est insuffisante.

## 2.5 Réaffectation manuelle par la société
La société doit pouvoir consulter ses livreurs, leurs disponibilités et les missions ; changer manuellement le livreur ; sélectionner un livreur proche et disponible ; saisir un motif obligatoire ; confirmer le transfert ; consulter l'historique.

Toute réaffectation conserve l'ancien livreur, le nouveau, l'auteur, la date/heure, le motif, l'état du colis et la preuve de remise si le colis était déjà collecté.

Avant collecte : réaffectation après validation serveur.
Après collecte : transfert de responsabilité obligatoire avec confirmation physique par le nouveau livreur.

---

# 3. Espace société de livraison

Créer ou compléter un tableau de bord partenaire avec :
- livreurs actifs, disponibles, occupés et hors ligne ;
- missions en attente, assignées, non récupérées, en cours et terminées ;
- retards et missions dépassant une heure ;
- incidents ouverts, pertes, dommages et retours ;
- changement manuel de livreur et recherche de livreurs proches ;
- transferts de responsabilité ;
- dossiers de remplacement et prise en charge financière ;
- performance par livreur et société ;
- historique non effaçable des affectations, scans et incidents.

Utiliser les données de localisation uniquement pour les besoins autorisés de la mission et selon les règles de confidentialité applicables.

---

# 4. Notifications de bout en bout

Créer un système centralisé d'événements et de notifications. Chaque événement est envoyé uniquement aux personnes concernées.

| Événement | Destinataires |
|---|---|
| Commande payée | Client, boutiques concernées |
| Livreur assigné | Client, boutique, livreur, société |
| Proposition de cession | Livreur initial |
| Proposition de course | Livreurs éligibles |
| Cession acceptée | Client, boutique, anciens/nouveaux livreurs, société |
| Réaffectation manuelle | Client, boutique, anciens/nouveaux livreurs, société |
| Livreur arrivé boutique | Boutique, livreur |
| Colis récupéré | Client, boutique, livreur, société |
| Départ en livraison / approche | Client |
| Incident déclaré | Client, boutique concernée, société, équipe habilitée |
| Perte ou dommage | Client, société, équipe habilitée, boutique selon le cas |
| Retour autorisé / confirmé | Client, boutique, livreur, société |
| Remplacement financé/préparé/livré | Client, vendeur, société, Kwetu Shop |
| Livraison confirmée | Client, boutique, société, Kwetu Shop |

Canaux : push mobile, notifications web, centre interne et email pour événements importants. Garantir idempotence, reprise après panne et historique consultable. Un like ne doit jamais devenir un message privé.

---

# 5. Parité fonctionnelle Web / Mobile

L'audit doit vérifier le code réel des deux plateformes. Une fonctionnalité décrite dans une ancienne documentation ne prouve pas qu'elle existe.

| Fonctionnalité | Web | Mobile |
|---|---|---|
| Scan QR et statut actualisé | Corriger | Auditer |
| Retour non autorisé bloqué | Ajouter/vérifier | Ajouter/vérifier |
| Incident avec preuves | Ajouter/vérifier | Ajouter/vérifier |
| Responsabilité après collecte | Ajouter/vérifier | Ajouter/vérifier |
| Perte et remplacement | Ajouter/vérifier | Ajouter/vérifier |
| Cession après 1 h | Ajouter/vérifier | Ajouter/vérifier |
| Acceptation par un autre livreur | Ajouter/vérifier | Ajouter/vérifier |
| Réaffectation partenaire | Ajouter/vérifier | Ajouter/vérifier |
| Transfert après collecte | Ajouter/vérifier | Ajouter/vérifier |
| Notifications de chaque étape | Corriger | Auditer |
| GPS et ETA cohérents | Corriger | Auditer |
| Facture vendeur avec commission privée | Ajouter/corriger | Ajouter/corriger |
| Facture client sans commission | Vérifier | Vérifier |

Les règles métier et contrôles d'autorisation sont appliqués côté serveur et partagés entre les deux clients. Ne pas créer deux implémentations divergentes.

---

# 6. Architecture technique et intégrité

Inspecter les modèles existants avant de créer ou modifier des tables. Réutiliser les structures équivalentes et éviter les doublons.

Concepts à couvrir selon l'architecture existante :
- commande globale et sous-commandes vendeur ;
- articles et variantes ;
- colis et contenu du colis ;
- missions de collecte/livraison ;
- affectations historisées ;
- scans de collecte et remise ;
- incidents ;
- transferts de responsabilité ;
- dossiers de remplacement ;
- devis et frais de transport ;
- règlements vendeurs et commissions ;
- événements et notifications.

Une commande globale peut avoir plusieurs sous-commandes, colis, missions et livreurs. Conserver une facture globale client et un QR principal si c'est le fonctionnement existant, avec autorisations limitées à chaque boutique, colis et mission.

## Séparation stricte des données financières
- Vue client : prix article, réduction, frais de livraison/cargo et total. Aucune commission ni net vendeur.
- Vue vendeur : ventes brutes, commission Kwetu Shop, frais éventuels, net vendeur et statut de règlement.
- Vue finance/admin : détails complets selon permissions.

Ne pas seulement masquer la commission en CSS. Ne pas l'inclure dans les réponses API client, PDF, emails, reçus, exports, notifications ou endpoints mobiles destinés au client.

Calculer la commission côté serveur. Enregistrer le taux et le montant appliqués à la vente dans un historique financier auditable. Le net vendeur peut être affiché dès la vente même si le paiement effectif reste en attente.

## Statuts et sécurité
- Statuts internes centralisés, libellés localisés pour les interfaces.
- Transitions contrôlées côté serveur.
- Chaque transition sensible enregistre acteur, heure, état précédent, nouvel état et motif.
- QR opaque sans données personnelles ni montants.
- Scans idempotents et transactionnels.
- Verrouillage empêchant deux collectes concurrentes.
- Transfert explicite de responsabilité après collecte.
- Journal d'audit non effaçable par les rôles opérationnels.
- Écritures financières traçables, pas de modification silencieuse de soldes.
- Aucun double débit client ni double paiement vendeur lors d'un remplacement.
- Contrôle des tâches planifiées et notifications pour éviter les doubles traitements.

---

# 7. Phases d'exécution

1. **Audit sans modification :** dépôts web/mobile, schéma Prisma, APIs, tâches, notifications, rôles, commandes, paiements et séparation commission client/vendeur. Livrer matrice Web/Mobile, causes probables, fichiers/endpoints concernés et risques.
2. **Corrections P0 achat :** QR, statuts, facture client sans commission, facture vendeur avec commission privée, frais/ETA, paiements et règlements idempotents.
3. **Messagerie/notifications :** séparation likes/messages, compteurs, titres et centre d'activité.
4. **UX :** variantes, recherche, miniatures vidéo, panier, formulaires, session, 404 et boutique par défaut.
5. **Sécurité logistique :** responsabilité après collecte, retours autorisés, incidents, transfert, cession après une heure et réaffectation manuelle.
6. **Pertes/remplacement :** dossier, prise en charge société, financement, préparation et nouvelle livraison.
7. **Parité mobile :** implémenter seulement les fonctions réellement absentes, vérifier push et permissions.
8. **Tests et déploiement :** tests unitaires, API, intégration, end-to-end, concurrence, permissions, finance et non-régression ; déploiement progressif et surveillance.

---

# 8. Tests obligatoires

1. Après scan QR de retrait, tous les écrans affichent immédiatement le statut final.
2. Le client voit prix et frais, jamais commission ni net vendeur.
3. Le vendeur voit brut, commission et net dès la confirmation de vente.
4. Aucun PDF, email, reçu, export ou endpoint client ne révèle la commission.
5. Un like n'est pas ajouté à la boîte de réception.
6. Compteurs lus/non lus cohérents.
7. Distance, devis et ETA cohérents pour un même calcul.
8. Taille/couleur conservées de la sélection à la commande.
9. Retour libre d'un colis collecté refusé.
10. Retour autorisé confirmé physiquement par la boutique.
11. Perte déclenchant un dossier de prise en charge société.
12. Remplacement sans second débit client.
13. Après une heure sans collecte, proposition de cession envoyée.
14. Nouveau livreur ne peut accepter que si la mission est encore disponible.
15. Deux livreurs ne peuvent collecter simultanément le même colis.
16. Après collecte, transfert avec preuve de remise au nouveau livreur.
17. Société capable de réaffecter manuellement avec historique conservé.
18. Notifications pertinentes reçues par les bons acteurs.
19. Commandes multi-boutiques/multi-livreurs cohérentes.
20. Web et mobile appliquent les mêmes règles serveur.

---

# 9. Prompt à exécuter dans Claude Code

Tu interviens sur le projet Kwetu Shop existant. Ta mission est d'auditer puis d'améliorer le web et le mobile en respectant strictement le présent document.

**Règles impératives :**
1. Commencer uniquement par l'audit sans modification.
2. Vérifier le statut Git, les branches et les changements non commités avant toute intervention.
3. Ne jamais écraser les modifications préexistantes de l'utilisateur.
4. Après l'audit, proposer une branche dédiée et attendre mon accord avant de changer l'état du dépôt.
5. Ne pas fusionner dans `main` sans autorisation explicite.
6. Ne pas modifier les modules hors périmètre.
7. Ne pas créer de modèles/tables en doublon.
8. Ne pas effectuer de migration destructive ni de migration en production sans validation.
9. Ne pas utiliser de données réelles de production pour les tests.
10. Ne pas déclarer une fonctionnalité terminée si elle n'est pas reliée au backend et testée.
11. Ne pas faire de build lourd pendant d'autres traitements coûteux sur le VPS.
12. Pour chaque phase, fournir fichiers modifiés, migrations, endpoints, tests, résultats et risques.
13. Si une règle métier ou financière est ambiguë, documenter la question et attendre validation plutôt que d'inventer une règle.

**Première action demandée : Phase 1 uniquement — audit sans modification.**

Livrer :
- inventaire des fonctionnalités existantes ;
- matrice Web/Mobile ;
- causes probables des bugs du rapport ;
- analyse de séparation commission client/vendeur sur API, UI, PDF et emails ;
- modèles et endpoints concernés ;
- risques de régression ;
- plan d'implémentation en petits lots.

**Ne modifier aucun fichier, aucune base de données et aucune configuration avant mon autorisation explicite.**
