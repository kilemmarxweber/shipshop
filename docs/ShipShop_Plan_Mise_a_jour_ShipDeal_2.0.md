# KWETU SHOP — PLAN DE MISE À JOUR SHIPDEAL 2.0

**Type :** Évolution fonctionnelle majeure  
**Statut :** Proposition à auditer et valider  
**Plateformes concernées :** Web, Android et iOS  
**Principe directeur :** ajouter l'achat anticipé ShopDeal sans modifier le fonctionnement des achats classiques sur stock réel.

---

## 1. Objectif

Faire évoluer ShopDeal vers un système complet permettant à un acheteur de payer un produit à l'avance, d'attendre son approvisionnement ou sa préparation, puis de choisir comment le récupérer lorsqu'il est prêt :

- retrait en boutique ;
- livraison, avec frais calculés et payés séparément.

Le vendeur doit gérer le cycle complet de la commande : approvisionnement, réception, mise à jour du stock, attribution des produits aux acheteurs, déclaration de disponibilité et notification automatique ou manuelle.

## 2. Règle fondamentale : deux circuits indépendants

### 2.1 Achat classique — `REAL_STOCK`

Conserver le parcours actuel sans changement de règles métier :

1. Le produit est disponible en stock réel.
2. L'acheteur passe commande.
3. L'acheteur paie.
4. Le vendeur confirme la commande selon le fonctionnement existant.
5. La commande suit le processus habituel de livraison ou de remise.
6. La réception est confirmée.

### 2.2 Achat anticipé — `SHIPDEAL`

Créer un parcours dédié :

1. L'acheteur choisit une offre ShopDeal.
2. Il accepte le prix ou conclut une négociation.
3. Il paie le prix du produit à l'avance.
4. Le vendeur gère l'approvisionnement.
5. Le vendeur enregistre la réception physique du produit.
6. Le système rapproche les quantités reçues des commandes payées.
7. Les unités sont attribuées aux acheteurs concernés.
8. Le vendeur ou le système déclare les colis prêts.
9. L'acheteur est notifié automatiquement ou manuellement.
10. L'acheteur choisit le retrait en boutique ou demande une livraison.
11. Les frais de livraison sont calculés et présentés avant acceptation.
12. La remise est confirmée et la commande est clôturée.

**Interdiction :** ne pas transformer implicitement une commande ShopDeal en commande classique. Le type d'achat et son historique doivent être conservés.

---

## 3. Phase 1 — Audit de l'existant

**Aucune modification de code pendant cette phase.**

Analyser notamment :

- architecture du dépôt, applications et services ;
- version et configuration Next.js, React Native et Expo ;
- authentification, rôles et permissions ;
- modèle actuel des commandes et de leurs articles ;
- fonctionnement actuel de ShopDeal et de la négociation ;
- paiements, liens de paiement, webhooks et remboursements ;
- stock, variantes, réservations et mouvements d'inventaire ;
- livraison, transporteurs, livreurs et calcul des frais ;
- notifications push Android/iOS et notifications internes ;
- historique, journaux, tâches asynchrones et événements ;
- tests existants, migrations, déploiement et compatibilité.

### Livrable de la phase 1

Produire un rapport comprenant :

1. architecture existante et flux actuels ;
2. fichiers, modules, API et tables concernés ;
3. fonctionnalités réutilisables ;
4. lacunes à combler ;
5. risques de régression ;
6. proposition d'intégration sans duplication ;
7. stratégie de tests et de migration.

Ne pas supposer que les tables ou services proposés dans ce document doivent être créés : vérifier d'abord si une structure équivalente existe.

**Point d'arrêt :** présenter le rapport et attendre une validation explicite avant toute modification.

---

## 4. Phase 2 — Architecture et base de données

Concevoir les changements à partir de l'audit. Réutiliser les modèles existants lorsque cela est pertinent.

### Responsabilités de données à couvrir

| Domaine | Responsabilité |
|---|---|
| Commandes ShopDeal | Informations de la réservation anticipée |
| Articles | Produit, variante, quantité et prix accepté |
| Paiement produit | Référence, montant, état et preuve du paiement |
| Approvisionnement | Fournisseur, quantités attendues et dates estimées |
| Réception | Quantités physiquement reçues et contrôlées |
| Attribution | Unités affectées à chaque commande et acheteur |
| Disponibilité | État du colis et date de mise à disposition |
| Notifications | Canal, événement, résultat et historique |
| Récupération | Retrait ou demande de livraison |
| Paiement livraison | Frais, acceptation et transaction distincte |
| Historique | Transitions et auteur de chaque action |

Les noms suivants sont des exemples de responsabilités, pas une obligation de créer ces tables si l'application possède déjà des équivalents :

- `shipdeal_orders`
- `shipdeal_order_items`
- `shipdeal_payments`
- `shipdeal_supply`
- `shipdeal_receipts`
- `shipdeal_allocations`
- `shipdeal_availability`
- `shipdeal_notifications`
- `fulfillment_requests`
- `delivery_payments`

### Champs et règles à prévoir

- type de commande : `REAL_STOCK` ou `SHIPDEAL` ;
- prix accepté et payé, conservé comme instantané historique ;
- quantité et variante exactes ;
- date estimée et date réelle de disponibilité ;
- état du paiement produit ;
- état de l'approvisionnement et de la réception ;
- méthode de récupération ;
- frais et état du paiement de livraison ;
- horodatages de disponibilité, retrait et remise ;
- références d'idempotence et identifiants des événements.

Prévoir des migrations sûres, une stratégie de sauvegarde, des contraintes d'intégrité et, lorsque possible, une procédure de retour arrière.

---

## 5. Phase 3 — Backend ShopDeal

### 5.1 Création et paiement anticipé

À la validation d'une commande :

1. vérifier que l'offre est active ;
2. vérifier le prix convenu, y compris une éventuelle remise négociée ;
3. vérifier les quantités et variantes commandables ;
4. créer la commande ShopDeal ;
5. enregistrer le paiement avec une clé d'idempotence ;
6. conserver le prix payé sans le recalculer à partir du prix courant du catalogue ;
7. enregistrer le délai estimé ;
8. notifier acheteur et vendeur.

Une commande n'est payée qu'après confirmation fiable du prestataire de paiement ou du processus de paiement existant.

### 5.2 Approvisionnement et délais

Le vendeur doit pouvoir :

- lancer l'approvisionnement ;
- renseigner une date estimée ;
- suivre les quantités attendues ;
- signaler un retard ;
- proposer une nouvelle date estimée ;
- informer l'acheteur ;
- enregistrer une réception partielle ou complète.

Une date estimée ne doit pas être présentée comme une garantie absolue.

### 5.3 Réception physique

Lors de la réception, le vendeur enregistre :

- produit et variante ;
- quantité attendue ;
- quantité réellement reçue ;
- quantité acceptée après vérification ;
- quantité endommagée ou manquante ;
- date et auteur de la réception ;
- éventuelles observations ou pièces justificatives.

Les réceptions partielles doivent être prises en charge. Les unités réellement reçues peuvent être attribuées aux commandes correspondantes, sans déclarer disponibles les quantités encore manquantes.

### 5.4 Stock et attribution

Règles impératives :

- distinguer stock physique, stock réservé et stock libre à vendre ;
- enregistrer chaque mouvement de stock ;
- ne jamais compter une unité réservée comme disponible à la vente ;
- rapprocher produit, variante et quantité ;
- attribuer les unités aux commandes payées éligibles ;
- empêcher qu'une unité soit attribuée à deux acheteurs ;
- effectuer les opérations critiques dans des transactions atomiques ;
- conserver la traçabilité des réaffectations et corrections.

L'ajout d'une quantité au stock ne doit **pas** rendre automatiquement toutes les commandes du même produit prêtes. Il faut vérifier l'unité, la variante, la quantité et l'attribution à chaque commande.

### 5.5 États métier

Définir une machine à états contrôlée côté serveur. Exemple de parcours nominal :

`PAID → SUPPLY_PENDING → SUPPLYING → RECEIVED → VERIFYING → READY → FULFILLMENT_SELECTED → COMPLETED`

Prévoir également les états ou événements distincts pour :

- réception partielle ;
- approvisionnement retardé ;
- produit indisponible ;
- annulation demandée ou confirmée ;
- remboursement en attente ou effectué ;
- livraison demandée ;
- frais de livraison en attente d'acceptation ;
- livraison payée ;
- livreur affecté ;
- colis pris en charge ;
- livraison en cours ;
- retrait confirmé ;
- remise confirmée.

Ne pas autoriser le client ou le vendeur à imposer directement un état interdit. Valider chaque transition selon le rôle, l'état précédent et les règles métier.

---

## 6. Phase 4 — Espace vendeur

Créer une section dédiée ShopDeal dans l'espace vendeur, sans mélanger les commandes anticipées et les ventes classiques.

### Tableau de bord

Afficher au minimum :

- commandes payées ;
- commandes en attente d'approvisionnement ;
- commandes en approvisionnement ;
- réceptions partielles ;
- produits reçus à vérifier ;
- colis prêts ;
- demandes de retrait ;
- demandes de livraison ;
- retards et anomalies.

### Actions vendeur

- consulter et filtrer les commandes ;
- consulter les acheteurs et articles concernés ;
- regrouper les besoins par produit et variante ;
- suivre les approvisionnements ;
- saisir les réceptions partielles ou complètes ;
- enregistrer les entrées et mouvements de stock ;
- attribuer les unités aux commandes ;
- vérifier et marquer les colis prêts ;
- traiter les demandes de retrait ;
- traiter les demandes de livraison ;
- consulter les paiements et historiques.

### Notification automatique ou manuelle

Prévoir une préférence configurable, avec possibilité de contrôle approprié :

**Mode automatique :** après réception, vérification et attribution réussies, le système peut marquer la commande prête et notifier l'acheteur selon les règles configurées.

**Mode manuel :** le vendeur sélectionne une commande ou un groupe de commandes déjà vérifiées, puis déclenche « Marquer comme prêt et notifier ».

Dans les deux modes, une notification de disponibilité ne doit jamais partir avant la confirmation de la disponibilité physique et de l'attribution du colis.

Prévoir l'envoi individuel même lorsqu'une action groupée est utilisée, ainsi qu'un historique des notifications, des échecs et des nouvelles tentatives.

---

## 7. Phase 5 — Espace acheteur

Ajouter une rubrique ShopDeal dans « Mes achats ».

L'acheteur doit pouvoir :

- consulter ses réservations anticipées ;
- voir le prix payé et le détail du produit ;
- voir la date estimée ;
- suivre les étapes d'approvisionnement ;
- être informé des retards et nouvelles dates ;
- voir si le produit est partiellement ou entièrement disponible ;
- recevoir une notification lorsque son colis individuel est prêt ;
- choisir le retrait en boutique ;
- demander une livraison ;
- consulter et accepter les frais avant paiement ;
- suivre la récupération et consulter la preuve de remise.

La demande de livraison peut être préparée à l'avance si nécessaire, mais elle ne doit pas être confirmée ni facturée avant que le produit soit prêt et que les conditions soient connues.

---

## 8. Phase 6 — Livraison, retrait et notifications

### Retrait en boutique

1. L'acheteur choisit le retrait.
2. Le vendeur reçoit la demande.
3. Le système génère un code ou QR code unique.
4. La boutique vérifie le code et l'identité selon le processus retenu.
5. Le retrait est confirmé.
6. La commande est clôturée.

### Livraison

1. L'acheteur demande une livraison.
2. Le vendeur ou le service de livraison vérifie la demande.
3. Le système calcule les frais selon les règles et données disponibles.
4. Les frais sont présentés clairement à l'acheteur.
5. L'acheteur accepte ou refuse.
6. Le paiement de livraison est enregistré séparément.
7. Le vendeur ou le système affecte un livreur.
8. Le livreur confirme la prise en charge.
9. L'acheteur reçoit les mises à jour de livraison.
10. La remise est confirmée par un code ou une preuve appropriée.
11. La commande est clôturée.

Le paiement du produit et celui de la livraison doivent avoir des références distinctes. Ne jamais facturer une seconde fois le produit lors du choix de la livraison.

### Notifications

Prévoir les notifications pertinentes pour :

- paiement confirmé ;
- approvisionnement commencé ;
- réception partielle ;
- produit reçu ;
- retard et nouvelle date estimée ;
- produit vérifié et prêt ;
- demande de retrait ;
- demande de livraison ;
- frais de livraison à accepter ;
- paiement de livraison confirmé ;
- livreur affecté ;
- colis pris en charge ;
- livraison en cours et proche ;
- retrait ou livraison terminé ;
- annulation et remboursement.

Les événements doivent être produits côté backend. Les notifications push Android/iOS doivent fonctionner lorsque l'application est fermée, avec un historique consultable dans l'application. Prévoir les reprises après échec sans envoyer de doublons nuisibles.

---

## 9. Phase 7 — Sécurité financière, permissions et tests

### Sécurité

- idempotence des paiements et des webhooks ;
- vérification de signature des webhooks selon le prestataire ;
- contrôle serveur des montants et références ;
- prix payé immuable dans l'historique de commande ;
- permissions strictes acheteur, vendeur, livreur et administrateur ;
- transitions d'état autorisées uniquement côté serveur ;
- transactions SQL pour réception et attribution ;
- prévention des doubles réservations et doubles attributions ;
- journal d'audit des opérations sensibles ;
- remboursements traçables ;
- contrôle des demandes de livraison et paiements associés.

Ne pas présenter le paiement anticipé comme un service de séquestre si le prestataire ne le propose pas réellement. Le mode de conservation et de reversement des fonds dépend des capacités et conditions du prestataire de paiement et des règles applicables.

### Tests obligatoires

| Scénario | Résultat attendu |
|---|---|
| Paiement répété | Une seule transaction prise en compte |
| Paiement échoué | Commande non déclarée payée |
| Réception partielle | Seules les unités reçues sont attribuées |
| Double réception | Pas de double entrée de stock |
| Attribution concurrente | Une unité attribuée une seule fois |
| Mauvaise variante | Attribution refusée |
| Notification répétée | Pas de doublon nuisible |
| Retard | Acheteur informé |
| Produit indisponible | Procédure d'annulation/remboursement traçable |
| Livraison non payée | Pas de prise en charge comme livraison confirmée |
| Retrait sans vérification | Pas de clôture |
| Vente classique | Parcours actuel inchangé |
| Permissions | Un utilisateur ne modifie pas la commande d'un autre |

Ajouter des tests unitaires, d'intégration, API, end-to-end et de non-régression selon les outils déjà présents dans le projet.

---

## 10. Phase 8 — Déploiement progressif

1. Sauvegarder la base et vérifier la procédure de restauration.
2. Déployer les migrations compatibles avec l'ancien code.
3. Vérifier les commandes et stocks existants.
4. Tester en environnement de staging.
5. Activer ShopDeal 2.0 pour un groupe de boutiques pilotes.
6. Vérifier paiements, stocks, attributions et notifications.
7. Corriger les anomalies.
8. Activer progressivement les autres vendeurs.
9. Publier les versions Web, Android et iOS après validation.
10. Surveiller les journaux, erreurs, paiements et notifications.

Prévoir des indicateurs de suivi et une possibilité de désactiver le nouveau parcours sans bloquer les achats classiques.

---

## 11. Critères de validation finale

- [ ] Le circuit `REAL_STOCK` fonctionne comme avant.
- [ ] Le circuit `SHIPDEAL` est distinct et traçable.
- [ ] Les paiements anticipés sont confirmés de manière fiable.
- [ ] Les prix négociés sont conservés.
- [ ] Le vendeur suit les approvisionnements.
- [ ] Les réceptions partielles sont gérées.
- [ ] Les entrées de stock sont exactes.
- [ ] Le stock réservé est séparé du stock libre.
- [ ] Chaque unité est attribuée au bon acheteur.
- [ ] Le vendeur peut déclarer un colis prêt.
- [ ] Les notifications automatiques et manuelles fonctionnent.
- [ ] L'acheteur peut choisir le retrait ou la livraison.
- [ ] Les frais de livraison sont présentés et payés séparément.
- [ ] La remise est confirmée de manière sécurisée.
- [ ] Les retards, annulations et remboursements sont traçables.
- [ ] Les notifications sont consultables dans l'application.
- [ ] Les applications Web, Android et iOS sont testées.
- [ ] Aucun défaut de régression critique n'est détecté.

---

## 12. Méthode de travail obligatoire avec Cursor

Travailler phase par phase en mode agent, sans demander une réécriture globale du projet.

Pour chaque phase :

1. annoncer les fichiers et modules concernés ;
2. expliquer les changements proposés ;
3. identifier les dépendances et risques ;
4. réaliser les modifications autorisées ;
5. exécuter les tests adaptés ;
6. présenter les résultats réels des tests ;
7. documenter les migrations et les procédures de déploiement ;
8. attendre la validation avant la phase suivante lorsqu'un point d'arrêt est prévu.

Ne jamais déclarer un test réussi s'il n'a pas été exécuté. Ne jamais supprimer ou réécrire une fonctionnalité existante sans justification et validation.

## 13. Première instruction à exécuter

**COMMENCER UNIQUEMENT PAR LA PHASE 1 : AUDIT COMPLET.**

- Lire le projet et sa documentation.
- Cartographier les flux existants.
- Identifier les composants réutilisables.
- Comparer le fonctionnement actuel aux besoins ShopDeal 2.0.
- Produire le rapport d'audit et la proposition d'architecture.
- Ne modifier aucun fichier, aucune migration, aucune configuration et aucune donnée.
- Attendre la validation explicite avant de commencer la Phase 2.

**Résultat attendu :** une évolution ShopDeal 2.0 intégrée proprement à Kwetu Shop, sans duplication inutile et sans régression des achats classiques.
