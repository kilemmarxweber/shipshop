# KUETU SHOP — Système logistique multi-villes, multi-provinces et international

## OBJECTIF GÉNÉRAL

Faire évoluer Kuetu Shop pour qu'il puisse fonctionner dans toutes les villes et provinces de la République démocratique du Congo, et permettre progressivement les livraisons internationales vers les pays voisins, notamment l'Angola et le Congo-Brazzaville.

Kuetu Shop ne doit plus être limité à Kinshasa ou à une seule ville.

Créer un système logistique intelligent capable de :
- Identifier automatiquement la ville de départ et la ville de destination.
- Distinguer les livraisons locales, régionales, interurbaines et internationales.
- Proposer les moyens de transport disponibles.
- Calculer les frais selon le poids réel du colis et le tarif applicable.
- Faire intervenir les livreurs partenaires pour les livraisons locales.
- Assurer le suivi du colis entre deux villes.
- Permettre aux boutiques de gérer leurs expéditions interurbaines.

IMPORTANT : commencer par auditer toute l'architecture existante avant de développer. Réutiliser les fonctionnalités existantes de Kuetu Shop, notamment les commandes, les livreurs, les partenaires, les paiements et le suivi.

---

## 1. GESTION GÉOGRAPHIQUE MULTI-VILLES

Créer un référentiel géographique structuré :

- Pays.
- Provinces ou régions.
- Villes.
- Communes.
- Quartiers.
- Zones de livraison.
- Coordonnées GPS.
- Codes géographiques uniques.

Prévoir au minimum la RDC avec ses différentes provinces et villes, puis permettre l'ajout d'autres pays.

Utiliser les codes ISO des pays et des identifiants géographiques stables.

Ne pas coder Kinshasa comme ville par défaut dans toute l'application.

Chaque boutique doit pouvoir définir :
- Son pays.
- Sa province.
- Sa ville.
- Sa commune.
- Son quartier.
- Son adresse.
- Ses coordonnées GPS.
- Ses zones de livraison couvertes.

Chaque client doit pouvoir enregistrer ses adresses de livraison avec les mêmes informations géographiques.

Permettre une administration centralisée des villes et zones disponibles.

---

## 2. CLASSIFICATION AUTOMATIQUE DES LIVRAISONS

Créer un moteur de classification logistique.

### Type A : Livraison locale

Conditions :
- Boutique et client dans la même ville.
- Destination couverte par une zone de livraison partenaire.

Fonctionnement :
- Affectation automatique à un livreur partenaire.
- Possibilité d'affectation manuelle.
- Frais calculés selon les règles locales existantes.
- Suivi GPS et notifications.
- Confirmation de livraison.

### Type B : Livraison régionale ou périphérique

Conditions :
- Destination dans une autre ville proche ou une zone périphérique.
- Liaison terrestre disponible.

Fonctionnement :
- Transport par véhicule par défaut.
- Possibilité de sélectionner un autre moyen disponible.
- Calcul des frais de transport.
- Transmission au partenaire de destination si une livraison finale est nécessaire.

### Type C : Livraison interurbaine

Conditions :
- Ville de destination différente de celle de la boutique.
- Destination située dans une autre zone urbaine de la RDC.

Moyens de transport :
- Bus.
- Véhicule.
- Avion.

Le système doit proposer uniquement les moyens réellement disponibles sur la route concernée.

L'avion peut être proposé par défaut pour les destinations éloignées lorsque la liaison aérienne est disponible.

Le bus peut être proposé comme solution alternative.

La boutique doit pouvoir confirmer le moyen de transport et les frais définitifs.

### Type D : Livraison internationale

Exemples :
- RDC vers Angola.
- RDC vers Congo-Brazzaville.
- RDC vers tout autre pays ajouté à la plateforme.

Règles :
- Une différence de pays déclenche toujours le parcours international.
- Vérifier les possibilités de transport transfrontalier.
- Prendre en compte les frais de transport, les formalités douanières et les frais éventuels.
- Prévoir un devis manuel si les tarifs ne sont pas encore configurés.
- Obtenir l'accord du client avant le paiement final des frais supplémentaires.

Ne jamais considérer deux villes de pays différents comme une livraison locale, même si elles sont proches géographiquement.

---

## 3. GESTION DU POIDS DES ARTICLES ET DES COLIS

### Lors de la publication d'un article

Ajouter un champ :
- Poids de l'article en kilogrammes.
- Champ facultatif.
- Valeur vide par défaut.
- Validation numérique positive.
- Possibilité de modifier le poids.

Le vendeur n'est pas obligé de renseigner le poids lorsqu'il publie un article.

Prévoir également, si pertinent :
- Longueur.
- Largeur.
- Hauteur.
- Unité de mesure.

### Lors de la préparation d'une livraison

Le poids total réel du colis emballé devient obligatoire avant de confirmer le transport.

Ajouter :
- Poids réel total en kg.
- Nombre de colis.
- Dimensions des colis si nécessaires.
- Poids volumétrique pour les transporteurs qui le pratiquent.
- Poids facturable.
- Photo facultative du colis.
- Confirmation par la boutique.

Si le poids des articles est renseigné, calculer automatiquement une estimation.

Si le poids des articles est absent, permettre à la boutique de saisir le poids réel du colis.

Ne jamais facturer à partir d'un poids estimé non confirmé.

Pour les transports aériens, prévoir la possibilité de calculer le poids volumétrique selon les règles du transporteur. Le poids facturable sera alors celui retenu par le transporteur, généralement le plus élevé entre poids réel et poids volumétrique.

---

## 4. TARIFICATION DU TRANSPORT

Créer un système de tarifs administrables.

Tarifs initiaux demandés :

- Avion : 2 USD/kg.
- Bus : 1,50 USD/kg.

Formule de base :

Coût cargo = poids facturable × tarif du moyen de transport.

Exemples :

5 kg :
- Avion : 10 USD.
- Bus : 7,50 USD.

10 kg :
- Avion : 20 USD.
- Bus : 15 USD.

20 kg :
- Avion : 40 USD.
- Bus : 30 USD.

Ces tarifs doivent être configurables.

Créer une gestion des tarifs avec :
- Pays de départ.
- Ville de départ.
- Pays de destination.
- Ville de destination.
- Moyen de transport.
- Prix par kilogramme.
- Minimum facturable.
- Devise.
- Transporteur.
- Date de validité.
- Statut actif ou désactivé.

Prévoir des tarifs spécifiques par route.

Le tarif général de 2 USD/kg pour l'avion et de 1,50 USD/kg pour le bus sert de valeur initiale, mais une route peut avoir un tarif différent.

Ne pas appliquer automatiquement un tarif lorsque la route n'est pas couverte.

Pour les transports internationaux, permettre des frais supplémentaires configurables ou un devis manuel.

Distinguer clairement :
- Frais de livraison locale.
- Frais cargo interurbain.
- Frais de livraison finale.
- Frais douaniers éventuels.
- Autres frais validés.

Éviter de facturer deux fois la même prestation.

---

## 5. PARCOURS DE COMMANDE DU CLIENT

Lorsqu'un client commande un produit :

1. Identifier la localisation de la boutique.
2. Identifier l'adresse de destination du client.
3. Déterminer si la livraison est locale, régionale, interurbaine ou internationale.
4. Proposer les moyens de transport disponibles.
5. Afficher le poids estimé si disponible.
6. Afficher une estimation des frais.
7. Demander confirmation si un devis définitif est nécessaire.
8. Présenter clairement le prix du produit, le cargo et la livraison finale.
9. Permettre au client d'accepter les frais avant leur paiement.

Si le poids réel n'est pas encore connu :
- Afficher un montant estimatif.
- Préciser que le montant final sera confirmé après pesée.
- Ne pas présenter une estimation comme un montant définitif.
- Demander l'accord du client sur le complément éventuel avant de le débiter.

Ne jamais effectuer de débit supplémentaire sans consentement.

---

## 6. ESPACE DE GESTION POUR LES BOUTIQUES

Ajouter une section « Expéditions nationales et internationales ».

La boutique doit pouvoir :

- Voir les commandes à expédier.
- Voir la ville et le pays de destination.
- Peser les colis.
- Enregistrer le poids réel.
- Sélectionner bus, véhicule ou avion.
- Consulter le tarif applicable.
- Ajouter un devis de transport.
- Indiquer le transporteur choisi.
- Enregistrer une référence de colis ou de billet cargo.
- Confirmer la remise du colis au transporteur.
- Suivre les différentes étapes.
- Consulter l'historique des expéditions.

La boutique reste responsable de la préparation et de la remise du colis au transporteur.

Pour les trajets interurbains, ne pas affecter automatiquement un livreur local comme s'il devait parcourir tout le trajet.

---

## 7. GESTION DES PARTENAIRES ET DES LIVREURS

Conserver le système existant de livraison locale.

Pour une livraison locale :
- Affectation automatique du livreur partenaire selon la zone, la disponibilité, la charge et les performances.
- Possibilité d'affectation manuelle.
- Scanner le colis au retrait.
- Notifier le client.
- Suivre le trajet.
- Confirmer la réception.

Pour une livraison interurbaine :
- La boutique remet le colis au transporteur.
- Enregistrer le départ.
- Enregistrer les étapes du transport.
- Enregistrer l'arrivée dans la ville de destination.
- Notifier le client et les partenaires concernés.

Si un partenaire Kuetu Shop est disponible dans la ville d'arrivée :
- Lui transmettre le colis.
- Lui permettre de confirmer sa réception.
- Lui permettre d'affecter un livreur local.
- Suivre la dernière partie de la livraison.
- Confirmer la remise au client.

Si aucun partenaire n'est disponible :
- Prévoir le retrait au point d'arrivée ou un traitement manuel.
- Ne pas créer de fausse affectation automatique.

---

## 8. SUIVI LOGISTIQUE MULTI-ÉTAPES

Créer un suivi avec des événements distincts :

1. Commande confirmée.
2. Préparation du colis.
3. Poids confirmé.
4. Frais de transport confirmés.
5. Paiement des frais validé.
6. Colis remis au transporteur.
7. Transport en cours.
8. Colis arrivé dans la ville de destination.
9. Colis reçu par le partenaire local.
10. Livreur local affecté.
11. Colis récupéré par le livreur.
12. Livraison en cours.
13. Colis livré.
14. Réception confirmée par le client.

Prévoir également :
- Retard.
- Colis perdu.
- Colis endommagé.
- Transport annulé.
- Retour à la boutique.
- Incident douanier.
- Échec de livraison.

Chaque événement doit enregistrer son auteur, sa date, sa référence et ses informations de preuve si nécessaire.

---

## 9. NOTIFICATIONS

Notifier les personnes concernées :

Client :
- Préparation de commande.
- Poids confirmé.
- Frais cargo disponibles.
- Demande d'approbation d'un complément.
- Départ du colis.
- Arrivée dans la ville.
- Livraison finale.
- Retard ou incident.

Boutique :
- Confirmation de paiement.
- Colis à préparer.
- Expédition à effectuer.
- Colis remis au transporteur.
- Confirmation de réception dans la ville de destination.

Partenaire :
- Colis attendu.
- Colis arrivé.
- Colis disponible pour affectation.
- Livraison terminée.
- Incident ou retard.

---

## 10. TABLEAU DE BORD ADMINISTRATEUR

Créer un espace d'administration logistique centralisé.

Fonctionnalités :
- Ajouter et modifier les pays.
- Gérer les provinces et les villes.
- Définir les zones périphériques.
- Configurer les routes entre villes.
- Définir les moyens de transport disponibles.
- Configurer les tarifs par kilogramme.
- Gérer les transporteurs.
- Gérer les partenaires de destination.
- Consulter toutes les expéditions.
- Consulter les incidents.
- Contrôler les délais.
- Consulter les revenus de transport.
- Identifier les routes non couvertes.

Prévoir des statistiques :
- Colis par ville.
- Colis par province.
- Colis par pays.
- Volume transporté en kg.
- Chiffre d'affaires cargo.
- Délais moyens par route.
- Taux de livraison réussie.
- Taux d'incidents.
- Performance des partenaires.

---

## 11. MODÈLE DE DONNÉES ET INTÉGRATION PRISMA

Avant de créer des tables, examiner les modèles existants dans `prisma/schema.prisma`.

Examiner notamment :
- `shop`
- `user`
- `courier`
- `courier_company`
- `delivery_zone`
- `shop_delivery_rate`
- `shop_handover`
- `delivery_event`
- `delivery_proof`
- `delivery_incident`
- `delivery_location`
- Les modèles de commande et de paiement.
- Les modèles de portefeuille et de transactions.

Concevoir les nouveaux modèles uniquement après cet audit.

Prévoir les entités nécessaires :
- Country.
- Province.
- City.
- Commune.
- DeliveryZone.
- TransportRoute.
- TransportProvider.
- TransportRate.
- Shipment.
- ShipmentPackage.
- ShipmentLeg.
- ShipmentEvent.
- ShipmentQuote.
- ShipmentPayment.

Ces noms sont des propositions : éviter de créer des doublons avec des modèles existants.

Chaque expédition doit être liée à la commande, à la boutique, au client, au pays et aux villes concernés.

Une expédition peut comporter plusieurs étapes et plusieurs transporteurs.

Utiliser des transactions Prisma pour les changements financiers et les affectations.

Prévoir des identifiants idempotents et un historique immuable des événements.

Conserver la compatibilité avec les anciennes commandes et les livraisons locales existantes.

---

## 12. SÉCURITÉ ET INTÉGRITÉ FINANCIÈRE

- Vérifier les permissions de chaque acteur.
- Un vendeur ne peut gérer que ses propres expéditions.
- Un partenaire ne peut voir que les colis qui lui sont attribués ou qui relèvent de ses zones autorisées.
- Un livreur ne voit que ses missions.
- Un client ne voit que ses commandes.
- Un administrateur autorisé peut gérer les routes et les tarifs.
- Ne jamais permettre au client de modifier le poids confirmé par la boutique.
- Ne jamais accepter un tarif transmis librement par le navigateur sans vérification serveur.
- Ne jamais débiter deux fois les frais cargo.
- Enregistrer toutes les modifications financières.
- Gérer les remboursements et les annulations.

---

## 13. TESTS ET LIVRAISON

Tester les scénarios suivants :

1. Boutique et client dans la même ville.
2. Boutique et client dans deux villes différentes de RDC.
3. Kinshasa vers une destination éloignée.
4. Destination sans transporteur disponible.
5. Livraison par bus.
6. Livraison par avion.
7. Colis de poids connu.
8. Colis sans poids produit renseigné.
9. Poids réel différent du poids estimé.
10. Devis supplémentaire accepté.
11. Devis supplémentaire refusé.
12. Livraison vers l'Angola.
13. Livraison vers le Congo-Brazzaville.
14. Destination internationale sans tarif configuré.
15. Réception par un partenaire de destination.
16. Absence de partenaire dans la ville d'arrivée.
17. Incident pendant le transport.
18. Annulation et remboursement.
19. Double confirmation ou double paiement.

Exécuter les tests, les vérifications TypeScript et le build.

Ne pas déployer en production sans validation.

## LIVRABLE FINAL

Présenter :
- L'audit de l'architecture actuelle.
- Les modèles réutilisés.
- Les nouveaux modèles nécessaires.
- Les migrations.
- Les API créées ou modifiées.
- Les écrans mobile et web ajoutés.
- Les règles de tarification.
- Les tests réalisés.
- Les éventuels points restant à configurer.

IMPORTANT : développer progressivement en préservant le fonctionnement actuel de Kuetu Shop. Ne pas remplacer le système de livraison local existant : l'étendre pour gérer les trajets interurbains et internationaux.