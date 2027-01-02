/**
 * Textes légaux et d'aide publiés dans l'app, sur le site et par /api/legal.
 * Généré par scripts/build-legal-content.mjs (dépôt de l'app) à partir de
 * docs/*.md — ne pas modifier à la main : corriger le .md puis relancer.
 *
 * Lignes de « body » : « # … » = sous-titre, « • … » = puce,
 * « | intitulé | valeur | … » = rangée de tableau, sinon paragraphe.
 */

export const LEGAL_SLUGS = ["aide","lexique","shiprewards","cgu","utilisation","confidentialite","vendeur","mentions-legales"] as const;

export type LegalSlug = (typeof LEGAL_SLUGS)[number];

export type LegalSection = { title: string; body: string[] };

export type LegalDoc = {
  slug: LegalSlug;
  title: string;
  /** Libellé court pour les menus. */
  label: string;
  intro: string;
  version: string;
  /** AAAA-MM-JJ */
  updatedAt: string;
  sections: LegalSection[];
};

/** Aide (lecture pratique) puis documents contractuels. */
export const HELP_SLUGS: LegalSlug[] = ["aide", "lexique", "shiprewards"];
export const POLICY_SLUGS: LegalSlug[] = [
  "cgu",
  "utilisation",
  "confidentialite",
  "vendeur",
  "mentions-legales",
];

export function isLegalSlug(value: unknown): value is LegalSlug {
  return (LEGAL_SLUGS as readonly unknown[]).includes(value);
}

const MONTHS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];

/** « 2026-12-12 » → « 12 décembre 2026 ». */
export function formatLegalDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export const LEGAL_DOCS: Record<LegalSlug, LegalDoc> = {
  "aide": {
    "slug": "aide",
    "title": "Aide et guide d’utilisation",
    "label": "Aide et guide",
    "intro": "Kuetu Shop est un réseau social de commerce : tu découvres des produits en vidéo, tu achètes en quelques touches et tu suis ta livraison jusqu’à chez toi. Ce guide explique les gestes essentiels. Les mots propres à Kuetu Shop sont expliqués dans le Lexique.",
    "version": "1.3",
    "updatedAt": "2026-12-29",
    "sections": [
      {
        "title": "Créer un compte et se connecter",
        "body": [
          "1. Ouvre Kuetu Shop et touche « Se connecter ».",
          "2. Inscris-toi avec ton téléphone ou ton e-mail et un mot de passe, ou continue avec Google, Facebook ou TikTok.",
          "3. Indique ta date de naissance et ton pays : il faut au moins 13 ans pour créer un compte (plus dans certains pays), et 18 ans pour vendre.",
          "4. Si ton compte Google, Facebook ou TikTok utilise l’e-mail d’un compte Kuetu Shop existant, Kuetu Shop te demande un code reçu par e-mail ou ton mot de passe avant de relier les deux.",
          "Mot de passe oublié ? Touche « Mot de passe oublié » sur l’écran de connexion : tu reçois un code de vérification."
        ]
      },
      {
        "title": "Trouver un produit",
        "body": [
          "• Pour toi : le fil vidéo des produits et des boutiques.",
          "• Découvrir : les boutiques, les catégories, la recherche et les filtres.",
          "• Stories : touche l’avatar d’une boutique pour voir ses nouveautés (72 heures).",
          "• Lives : achète pendant une présentation en direct.",
          "• Assistant : pose ta question ou décris ce que tu cherches.",
          "• Introuvable ? Publie un besoin dans Je cherche : les vendeurs te font des offres.",
          "Avant d’acheter, regarde les photos, la description, le prix vert (le prix payé), l’état du produit et le niveau de confiance de la boutique (étoiles, badge Boutique vérifiée)."
        ]
      },
      {
        "title": "Acheter et payer",
        "body": [
          "1. Ouvre le produit et touche « Acheter », ou « Au sac » pour l’ajouter au panier.",
          "2. Choisis la livraison ou le retrait en boutique, puis indique ton adresse et ton téléphone.",
          "3. Vérifie le total : prix, frais de livraison et autres frais.",
          "4. Paie par Mobile Money (M-Pesa, Orange Money, Airtel Money) ou avec le solde de ton portefeuille. Le paiement en espèces à la livraison n’est pas proposé.",
          "5. Garde la référence de transaction.",
          "Ton argent est bloqué jusqu’à ta confirmation de réception : le vendeur n’est payé qu’après."
        ]
      },
      {
        "title": "Négocier avec un vendeur (ShopDeal)",
        "body": [
          "1. Ouvre la page de la boutique et touche le bouton de message (« Message dans Kuetu Shop »).",
          "2. Le vendeur peut t’envoyer un ShopDeal : un prix spécial, la quantité, la livraison et le total.",
          "3. Accepte, refuse ou fais une contre-proposition, puis paie par le lien sécurisé.",
          "Ne paie jamais un vendeur en dehors de l’application : sans trace, pas de remboursement ni d’aide de Kuetu Shop."
        ]
      },
      {
        "title": "Précommander un produit (ShopDeal précommande)",
        "body": [
          "Une boutique vérifiée peut te proposer un produit qui n’est pas encore en stock.",
          "1. Le ShopDeal porte la mention « Précommande » et une date de disponibilité estimée (pas une garantie).",
          "2. Tu paies le produit maintenant : la somme est versée à la boutique vérifiée pour qu’elle prépare ta commande.",
          "3. Suis les étapes dans Profil > Mes commandes > Précommandes : approvisionnement, réception, colis prêt.",
          "4. Quand ton colis est prêt, choisis le retrait en boutique (QR de remise) ou la livraison : les frais te sont présentés, tu les acceptes et tu les paies à part.",
          "5. Tu peux demander l’annulation avant la remise. Si le vendeur l’accepte, ou si le produit est indisponible, tu es remboursé en entier sur ton portefeuille. Si la boutique doit d’abord rendre la somme reçue, ton remboursement est mis en attente : il se fait automatiquement dès qu’elle l’a rendue, et la boutique est suspendue si elle ne l’a pas fait sous 7 jours."
        ]
      },
      {
        "title": "Suivre et recevoir sa commande",
        "body": [
          "1. Ouvre Profil > Mes commandes : statut, suivi du livreur sur la carte, reçu.",
          "2. À la remise, vérifie le produit.",
          "3. S’il est conforme, laisse scanner ton QR de remise : c’est ta confirmation de réception.",
          "4. S’il ne l’est pas, ne laisse pas scanner ton QR et écris au vendeur depuis la commande."
        ]
      },
      {
        "title": "Problème avec une commande",
        "body": [
          "• Tant que tu n’as pas confirmé la réception, le vendeur n’est pas payé.",
          "• Tu peux annuler une commande tant que le QR n’a pas été scanné et que la réception n’est pas en cours de confirmation.",
          "• Écris d’abord au vendeur depuis la commande. Sans solution, contacte le support à ShipShop@klambocore.com avec ta référence de commande.",
          "• Un souci après la remise (article cassé, mauvaise taille, mauvais produit) : ouvre ta commande et touche « Signaler un souci » dans les 48 heures. La boutique reçoit un message urgent et l’équipe Kuetu Shop peut t’accorder un remboursement. L’article est remboursé en entier ; la livraison, seulement si le livreur n’a jamais récupéré l’article.",
          "• Les règles de remboursement sont dans les CGU (article 12)."
        ]
      },
      {
        "title": "Portefeuille",
        "body": [
          "• Profil > Portefeuille : tes trois compartiments (Recharges, Ventes, Livraisons) en USD et CDF.",
          "• Déposer : par Mobile Money (frais 5 %).",
          "• Retirer : vers ton numéro Mobile Money. Les gains de ventes se retirent gratuitement ; les recharges et les gains de livraison, avec 5 % de frais.",
          "• Envoyer à un autre compte Kuetu Shop : gratuit.",
          "• Minimum d’un dépôt ou d’un retrait : 5 $US ou 5 000 CDF."
        ]
      },
      {
        "title": "Vendre sur Kuetu Shop",
        "body": [
          "1. Profil > Ouvrir ma boutique : nom, photo, contacts, horaires.",
          "2. Fais vérifier ton identité (Profil > Paramètres > Compte > Vérification d’identité) pour obtenir le badge Boutique vérifiée et 3 étoiles.",
          "3. Publie tes produits depuis l’onglet Publier : photos ou vidéo, prix, stock, options.",
          "4. Suis tes commandes dans Profil > Outils vendeur. Prépare, remets, et fais scanner le QR du client.",
          "5. Tes gains arrivent dans le compartiment Ventes à la confirmation de réception (commission de 5 % au plus) et se retirent gratuitement.",
          "6. Pour vendre plus : promotions ShopRewards, ShopDeal, ShopBoost, stories, lives et ShopCreator. Réduction, ShopBoost et commission Créateur se règlent dans Profil > Paramètres > Ma boutique > Mes produits > « Promo & boost », ou depuis la fiche de ton produit (bloc « Promo et visibilité »). Tout est expliqué dans la Politique vendeur."
        ]
      },
      {
        "title": "Créer et animer",
        "body": [
          "• Profil > Créer et animer : lives, studio créateur, communauté.",
          "• En live, présente tes produits ; tes spectateurs achètent sans quitter le live et peuvent t’envoyer des cadeaux.",
          "• Avec le badge Influenceur (2 000 abonnés et identité vérifiée), tu peux recevoir des cadeaux en dehors des lives et de la publicité rémunérée.",
          "• Profil > Missions & classement : les défis du moment."
        ]
      },
      {
        "title": "Billets d’événements",
        "body": [
          "• Achète ta place dans l’application. Ton billet et son QR sont dans Profil > Mes billets.",
          "• Le QR est scanné à l’entrée et ne sert qu’une fois."
        ]
      },
      {
        "title": "Livraison et espace livreur",
        "body": [
          "• Les frais de livraison s’affichent avant le paiement. Tu suis ton livreur sur la carte.",
          "• Les livreurs Kuetu Shop gèrent leurs courses dans Profil > Espace livreur et peuvent y signaler un incident."
        ]
      },
      {
        "title": "Sécurité de ton compte",
        "body": [
          "• Utilise un mot de passe robuste et unique ; ne partage jamais tes codes de vérification ni ton code Mobile Money.",
          "• Vérifie tes connexions dans Profil > Paramètres > Sécurité et autorisations.",
          "• Signale toute activité suspecte à ShipShop@klambocore.com."
        ]
      },
      {
        "title": "Signaler un contenu ou un compte",
        "body": [
          "• Touche l’icône drapeau « Signaler » : sur la fiche d’un produit, la page d’une boutique, une story, un live, une conversation ou une demande « Je cherche ». Pour un commentaire, touche « Signaler » sous le commentaire.",
          "• Choisis le motif, ajoute des précisions si tu veux (numéro de commande, ce qui s’est passé) et envoie.",
          "• Ton signalement est confidentiel : la personne signalée ne sait pas qui l’a envoyé. En cas de danger immédiat, contacte aussi les autorités."
        ]
      },
      {
        "title": "Tes données et ton compte",
        "body": [
          "• Profil > Paramètres > Confidentialité : recommandations personnalisées (à activer ou non) et documents.",
          "• Profil > Notifications : choisis les notifications que tu reçois.",
          "• Supprimer ton compte : Profil > Paramètres > Compte > Supprimer mon compte, ou https://shipshop.klambocore.com/legal/suppression-donnees."
        ]
      },
      {
        "title": "Assistance",
        "body": [
          "Pour toute difficulté (compte, commande, paiement, livraison, publication), écris à ShipShop@klambocore.com (ou contact@klambocore.com) en indiquant ta référence de commande ou le nom de ta boutique."
        ]
      }
    ]
  },
  "lexique": {
    "slug": "lexique",
    "title": "Lexique Kuetu Shop",
    "label": "Lexique Kuetu Shop",
    "intro": "Les mots de Kuetu Shop expliqués simplement : ce que c’est, à quoi ça sert, et où le trouver dans l’application. Les règles complètes figurent dans les CGU et la Politique vendeur.",
    "version": "1.2",
    "updatedAt": "2027-01-02",
    "sections": [
      {
        "title": "ShopDeal",
        "body": [
          "Une offre à prix négocié. Dans une conversation, le vendeur t’envoie un prix spécial pour un produit : prix, quantité, livraison, total, et parfois une date limite. Tu acceptes, tu refuses ou tu fais une contre-proposition. Tu paies par le lien sécurisé Kuetu Shop, et ton argent reste protégé comme pour un achat normal. Où : Messages, ou le bouton de message sur la page d’une boutique."
        ]
      },
      {
        "title": "Précommande ShopDeal",
        "body": [
          "Un ShopDeal pour un produit pas encore en stock, proposé seulement par une boutique vérifiée. Tu paies le produit maintenant : la somme est versée à la boutique vérifiée pour préparer ta commande. La date affichée est une estimation. Quand ton colis est prêt, tu es prévenu et tu choisis le retrait en boutique ou la livraison (frais calculés à ce moment, payés à part). Produit indisponible ou annulation acceptée : tu es remboursé en entier sur ton portefeuille, automatiquement, dès que la boutique a rendu la somme reçue (7 jours au plus, sinon elle est suspendue). Où : Profil > Mes commandes > Précommandes, ou le lien du ShopDeal dans Messages."
        ]
      },
      {
        "title": "ShopRewards",
        "body": [
          "Le programme qui récompense les vendeurs qui baissent leurs prix avec l’outil Réduction. Selon la réduction (Light 5 à 9 %, Standard 10 à 14 %, Forte 15 à 19 %, Flash 20 % et plus), le vendeur gagne des ShopPoints, du ShopCash et une mise en avant gratuite. Un simple changement de prix ne compte pas. Où : Profil > Aide et informations > Programme ShopRewards."
        ]
      },
      {
        "title": "ShopCash",
        "body": [
          "L’argent gagné par un vendeur grâce à ShopRewards : 10 % du montant de la réduction accordée, versé quand le client confirme la réception. Exemple : produit à 100 $ vendu −20 % ; le client paie 80 $ ; le vendeur reçoit 2 $ de ShopCash. Il arrive dans le compartiment Ventes du portefeuille et il est repris si la commande est annulée ou remboursée."
        ]
      },
      {
        "title": "ShopPoints",
        "body": [
          "Les points des boutiques. Chaque promotion officielle en rapporte (de 50 à 500 points). Ils font monter la boutique de palier : Bronze, Silver (1 000), Gold (5 000), Platinum (20 000), Legend (50 000). Les paliers Platinum et Legend paient 0,5 point de commission en moins. Les ShopPoints n’ont pas de valeur en argent."
        ]
      },
      {
        "title": "Outil Réduction",
        "body": [
          "L’outil qui crée une promotion officielle sur un produit : pourcentage, durée (période ou définitif). Le prix barré est calculé par Kuetu Shop sur les prix des 14 derniers jours, pour éviter les fausses réductions. Où : dans l’application, Profil > Paramètres > Ma boutique > Mes produits > « Promo & boost » (ou bloc « Promo et visibilité » sur la fiche du produit), onglet « Réduction » ; aussi sur le site, page du produit."
        ]
      },
      {
        "title": "ShopBoost",
        "body": [
          "La mise en avant payante d’un produit dans le fil « Pour toi » d’une zone (ville, commune, quartier ou avenue). Le produit apparaît environ une carte sur six avec la mention « Sponsorisé ». De 3 $US pour 1 jour à 800 $US pour 1 an. Le vendeur voit les vues et les clics. Où : dans l’application, Profil > Paramètres > Ma boutique > Mes produits > « Promo & boost », onglet « ShopBoost » ; aussi sur le site, page du produit."
        ]
      },
      {
        "title": "ShopPro",
        "body": [
          "L’abonnement optionnel des vendeurs : 10 $US pour 30 jours, pour des outils étendus (rapports et analyses). Il n’est pas nécessaire pour vendre ni pour être visible. Où : Profil > Outils vendeur > Mes boutiques."
        ]
      },
      {
        "title": "ShopCreator",
        "body": [
          "Le programme qui rémunère les créateurs. Le vendeur fixe une commission sur un produit (jusqu’à 50 %) ; le créateur partage le lien du produit et touche cette commission quand la vente vient de son lien et que le client confirme la réception. Quand il accepte un créateur pour ses lives, le vendeur fixe sa part pour tous ses produits ouverts aux créateurs, et un taux à part pour ses promotions. Où : pour le vendeur, Profil > Paramètres > Ma boutique > Mes produits > « Promo & boost », onglet « ShopCreator »."
        ]
      },
      {
        "title": "Comptes connectés",
        "body": [
          "La connexion de tes comptes externes à Kuetu Shop : Google, TikTok, TikTok Shop, Facebook, Facebook Business, Instagram Business, Google Merchant. Pour te connecter plus vite et, si tu vends, importer ton catalogue et tes médias. Tu peux déconnecter un compte à tout moment. Où : Profil > Paramètres > Sécurité et autorisations > Comptes connectés."
        ]
      },
      {
        "title": "Je cherche (ShopNeeds)",
        "body": [
          "Tu ne trouves pas un produit ? Publie ton besoin (photo, budget, quartier) : les vendeurs te font des offres, tu compares, tu discutes, puis tu acceptes la meilleure. C’est gratuit et le paiement reste protégé. Où : onglet Publier > Je cherche."
        ]
      },
      {
        "title": "Portefeuille (ShopWallet)",
        "body": [
          "Ton argent dans Kuetu Shop, en USD et en CDF, rangé en trois compartiments : Recharges (l’argent que tu déposes pour acheter), Ventes (tes gains de vendeur et ton ShopCash, retrait gratuit) et Livraisons (tes gains de livreur). Dépôt et retrait par Mobile Money (M-Pesa, Orange Money, Airtel Money). Où : Profil > Portefeuille."
        ]
      },
      {
        "title": "Solde bloqué",
        "body": [
          "Quand tu paies, ton argent est bloqué : le vendeur voit que c’est payé, mais il ne reçoit l’argent qu’après ta confirmation de réception. Si le produit n’est pas conforme, ne confirme pas et contacte le vendeur puis le support."
        ]
      },
      {
        "title": "QR de remise",
        "body": [
          "Le code unique de ta commande, dans Mes commandes. Il est scanné à la remise du produit : c’est ta confirmation de réception, qui débloque le paiement du vendeur. Vérifie toujours le produit avant de laisser scanner ton QR."
        ]
      },
      {
        "title": "Boutique vérifiée et étoiles",
        "body": [
          "Une boutique vérifiée a un vendeur dont l’identité a été contrôlée par Kuetu Shop. Elle affiche le badge Boutique vérifiée et 3 étoiles ; 5 étoiles si elle a aussi au moins 20 ventes et des réductions sur au moins 30 % de ses produits. Une boutique non vérifiée n’a pas d’étoiles."
        ]
      },
      {
        "title": "Badges Actif et Influenceur",
        "body": [
          "Le badge Actif récompense les comptes actifs : au moins 12 jours d’activité et 20 interactions sur 30 jours. Le badge Influenceur s’obtient avec au moins 2 000 abonnés et une identité vérifiée : il permet de recevoir des cadeaux en dehors des lives et de la publicité rémunérée. Les badges sont recalculés chaque mois."
        ]
      },
      {
        "title": "Lives et cadeaux",
        "body": [
          "En live, les vendeurs et créateurs présentent leurs produits en direct : tu poses tes questions et tu achètes sans quitter le live. Tu peux envoyer un cadeau virtuel payé avec ton portefeuille : Spark (0,10 $US), Boost (0,50 $US) ou Crown (2 $US). Le créateur en reçoit 70 %. Où : Profil > Créer et animer > Lives."
        ]
      },
      {
        "title": "Stories",
        "body": [
          "De courtes publications des boutiques (nouveautés, promotions, coulisses), visibles 72 heures puis supprimées automatiquement. Touche l’avatar d’une boutique pour voir ses stories."
        ]
      },
      {
        "title": "Pour toi",
        "body": [
          "Le fil vidéo de Kuetu Shop. Il peut être personnalisé selon ton activité si tu l’as accepté (Profil > Paramètres > Confidentialité). Les produits mis en avant y portent la mention « Sponsorisé »."
        ]
      },
      {
        "title": "Missions et challenges",
        "body": [
          "Des défis proposés par Kuetu Shop ou par des marques partenaires : visiter des boutiques, découvrir des catégories, partager un produit, publier une vidéo sur un thème… Les règles et les récompenses sont indiquées dans chaque challenge. Où : Profil > Missions & classement."
        ]
      },
      {
        "title": "Billets",
        "body": [
          "Les places de concerts et d’événements vendues par Kuetu Shop pour un artiste ou une organisation. Ton billet contient un QR unique, scanné à l’entrée. Où : Profil > Mes billets."
        ]
      },
      {
        "title": "Assistant Kuetu Shop",
        "body": [
          "L’assistant qui répond à tes questions sur Kuetu Shop (acheter, payer, vendre, livraison) et cherche des produits pour toi. Il ne peut ni annuler ni rembourser une commande : pour ça, passe par la commande ou le support."
        ]
      },
      {
        "title": "Livreur Kuetu Shop",
        "body": [
          "La personne qui apporte ta commande. Tu la suis sur la carte pendant la course. Les livreurs ont leur espace (Profil > Espace livreur) et leurs gains arrivent dans le compartiment Livraisons du portefeuille."
        ]
      },
      {
        "title": "Commission",
        "body": [
          "La part que Kuetu Shop garde sur une vente payée dans l’application : 5 % de base, jusqu’à 3,5 % pour les boutiques qui vendent beaucoup. Elle est retenue seulement quand le client confirme la réception. Aucune commission sur une vente payée hors Kuetu Shop, mais aucune protection non plus."
        ]
      }
    ]
  },
  "shiprewards": {
    "slug": "shiprewards",
    "title": "Programme ShopRewards",
    "label": "Programme ShopRewards",
    "intro": "Baisse un prix avec l’outil Réduction : tu gagnes des ShopPoints, du ShopCash à la réception et une mise en avant gratuite. Un simple changement de prix ne compte pas.",
    "version": "1.3",
    "updatedAt": "2027-01-02",
    "sections": [
      {
        "title": "Créer une promotion",
        "body": [
          "• La réduction se crée dans l’application (Profil > Paramètres > Ma boutique > Mes produits, bouton « Promo & boost », ou sur la fiche de votre produit, bloc « Promo et visibilité ») ou sur le site Kuetu Shop (page du produit), onglet « Réduction ». Choisissez le pourcentage (1 à 90 %), puis une durée (de 24 heures à 30 jours) ou « Sans fin », et activez. Vous pouvez arrêter la promotion à tout moment.",
          "• Une seule promotion active par produit. Durée minimale : 1 heure.",
          "• Le prix barré est le prix de référence calculé par Kuetu Shop : le prix pratiqué 14 jours avant, ou le dernier prix de vente des 14 derniers jours s’il est plus bas. Remonter un prix juste avant une promotion ne sert donc à rien.",
          "• Le prix vert, seul facturé, est le prix de référence moins la réduction."
        ]
      },
      {
        "title": "Barème",
        "body": [
          "| Sans palier | Réduction : Moins de 5 % | Récompenses à l’activation : Le prix baisse, sans ShopPoints ni ShopCash",
          "| Light | Réduction : 5 à 9 % | Récompenses à l’activation : 50 ShopPoints",
          "| Standard | Réduction : 10 à 14 % | Récompenses à l’activation : 120 ShopPoints, 48 h de mise en avant, commission réduite de 1 point sur les 10 ventes suivantes",
          "| Forte | Réduction : 15 à 19 % | Récompenses à l’activation : 250 ShopPoints, 72 h de mise en avant",
          "| Flash | Réduction : 20 % et plus | Récompenses à l’activation : 500 ShopPoints, 72 h de mise en avant ; 3 promotions Flash par semaine au maximum",
          "• Une réduction de plus de 70 % est vérifiée par Kuetu Shop avant toute récompense.",
          "• Le ShopCash s’ajoute à chaque vente en promotion, à la confirmation de remise."
        ]
      },
      {
        "title": "ShopCash et ShopPoints",
        "body": [
          "• ShopCash : 10 % du montant de la réduction, crédité au compartiment Ventes quand le Client confirme la réception. Exemple : produit à 100 $, réduction de 20 % ; le Client paie 80 $ ; vous recevez 2 $ de ShopCash.",
          "• ShopPoints : ils s’accumulent et font monter votre boutique de palier. Ils n’ont pas de valeur en argent.",
          "| Bronze | ShopPoints : De 0 à 999 | Avantages : Palier de départ",
          "| Silver | ShopPoints : À partir de 1 000 | Avantages : Badge Silver",
          "| Gold | ShopPoints : À partir de 5 000 | Avantages : Badge Gold",
          "| Platinum | ShopPoints : À partir de 20 000 | Avantages : Badge Platinum, commission réduite de 0,5 point",
          "| Legend | ShopPoints : À partir de 50 000 | Avantages : Badge Legend, commission réduite de 0,5 point",
          "• Vos ShopPoints, votre palier et votre ShopCash du mois s’affichent dans vos outils vendeur (carte ShopRewards).",
          "• Les meilleures offres de la semaine apparaissent dans un classement public, sans l’identité des acheteurs."
        ]
      },
      {
        "title": "Interdits et clawback",
        "body": [
          "• Interdit : gonfler un prix pour afficher une fausse réduction, acheter ses propres produits ou les faire acheter par un proche ou un second compte, créer des commandes fictives, promettre un autre prix que le prix vert.",
          "• Clawback : si une commande est annulée, remboursée ou frauduleuse, Kuetu Shop reprend le ShopCash et les ShopPoints liés à cette vente.",
          "• En cas d’abus, Kuetu Shop peut suspendre la promotion, retirer les badges ou suspendre le compte (Politique d’utilisation).",
          "• Le cashback pour les Clients n’est pas encore proposé."
        ]
      }
    ]
  },
  "cgu": {
    "slug": "cgu",
    "title": "Conditions générales d’utilisation",
    "label": "Conditions générales (CGU)",
    "intro": "Ces CGU forment un ensemble avec la Politique d’utilisation, la Politique vendeur, la Politique de confidentialité et les Mentions légales. Le Lexique Kuetu Shop explique les noms de nos services ; il n’ajoute aucune obligation. En cas de contradiction, une disposition légale impérative l’emporte toujours sur ces documents.",
    "version": "1.6",
    "updatedAt": "2027-01-02",
    "sections": [
      {
        "title": "Article 1 – Objet",
        "body": [
          "Les présentes conditions générales d’utilisation (les « CGU ») fixent les règles d’accès et d’utilisation de l’application mobile et du site Kuetu Shop, réseau social de commerce édité par Kuetu Shop SARL (« Kuetu Shop », « nous »).",
          "Kuetu Shop permet notamment :",
          "• de créer et gérer un compte, de suivre des boutiques et des créateurs ;",
          "• de découvrir des produits en photo, en vidéo, en story et en live ;",
          "• d’acheter et de vendre des produits entre Vendeurs et Clients, y compris à un prix négocié (ShopDeal) ;",
          "• de publier un besoin et de recevoir des offres (Je cherche, aussi appelé ShopNeeds) ;",
          "• de payer via le Portefeuille Kuetu Shop et le Mobile Money, et de suivre les commandes et les livraisons ;",
          "• de promouvoir des produits (outil Réduction, ShopRewards, ShopBoost, ShopCreator) et d’utiliser des outils vendeur (ShopPro, Comptes connectés) ;",
          "• d’acheter des billets d’événements, de participer à des challenges et d’envoyer des cadeaux pendant les lives.",
          "Principe du paiement Kuetu Shop : l’argent est bloqué à la commande, puis versé au Vendeur quand le Client confirme la réception. Seule exception : la précommande ShopDeal d’une boutique vérifiée (article 15)."
        ]
      },
      {
        "title": "Article 2 – Définitions",
        "body": [
          "• Plateforme : l’application mobile, le site web et les services Kuetu Shop.",
          "• Utilisateur : toute personne qui crée un compte. Il peut être Client, Vendeur, Créateur, Livreur, ou plusieurs à la fois.",
          "• Client (ou Acheteur) : utilisateur qui commande et paie des produits, répond à une offre ou achète un billet.",
          "• Vendeur : utilisateur majeur qui ouvre une boutique sur Kuetu Shop et y publie des produits.",
          "• Créateur : utilisateur qui publie des vidéos, fait des lives ou fait la promotion de produits via ShopCreator.",
          "• Livreur : personne employée par Kuetu Shop SARL, ou partenaire logistique autorisé, chargée d’acheminer les commandes.",
          "• Portefeuille (ShopWallet) : l’espace de paiement de l’utilisateur dans l’application. Il comprend trois compartiments : Recharges (argent déposé), Ventes (gains de Vendeur) et Livraisons (gains de Livreur).",
          "• Prestataire de paiement : CinetPay ou tout autre établissement agréé qui traite les paiements Mobile Money.",
          "• Solde bloqué : le montant payé par le Client, réservé jusqu’à la confirmation de remise, puis versé au Vendeur.",
          "• QR de remise : le code unique affiché dans l’application du Client et scanné à la remise pour confirmer la réception.",
          "• Commission : la rémunération de Kuetu Shop prélevée sur une vente payée via Kuetu Shop.",
          "• Je cherche (ShopNeeds) : la fonction où un Client publie un besoin et reçoit des offres de Vendeurs.",
          "• ShopDeal : une offre à prix négocié envoyée par un Vendeur à un Client dans la messagerie.",
          "• Outil Réduction : l’outil qui permet au Vendeur de créer une promotion officielle.",
          "• ShopRewards : le programme qui récompense les promotions créées via l’outil Réduction, par des ShopPoints, du ShopCash et de la visibilité.",
          "• ShopBoost : la mise en avant payante d’un produit dans le fil d’une zone.",
          "• ShopPro : l’abonnement optionnel qui donne au Vendeur des outils étendus.",
          "• ShopCreator : le programme qui rémunère un Créateur pour les ventes qu’il apporte.",
          "• Comptes connectés : la connexion de comptes externes (Google, TikTok, Facebook, Instagram…) pour se connecter ou importer un catalogue.",
          "• Niveau de confiance : les étoiles affichées sur une boutique selon sa vérification et son activité (article 6).",
          "• Organisateur : l’artiste ou l’organisation pour qui Kuetu Shop vend des billets d’événement."
        ]
      },
      {
        "title": "Article 3 – Acceptation des CGU",
        "body": [
          "L’utilisateur prend connaissance des CGU avant d’utiliser les services. L’acceptation se fait à l’inscription ; Kuetu Shop conserve la date et la version acceptée. La création d’un compte ou l’utilisation de l’application vaut acceptation, sous réserve des exigences légales relatives au consentement. Si vous n’acceptez pas les CGU, vous ne devez pas utiliser la Plateforme.",
          "La Politique d’utilisation fait partie des CGU et s’applique à tous. Les Vendeurs acceptent en plus la Politique vendeur, qui fait aussi partie des CGU."
        ]
      },
      {
        "title": "Article 4 – Compte, âge, vérification et sécurité",
        "body": [
          "1. Âge minimum. Pour créer un compte, il faut avoir au moins 13 ans, ou l’âge plus élevé que fixe la loi de votre pays pour utiliser seul un service en ligne (par exemple 15 ans en France, 16 ans en Allemagne). Kuetu Shop demande la date de naissance et le pays.",
          "2. Utilisateurs mineurs. Un utilisateur mineur peut acheter avec l’accord et sous la responsabilité de ses parents ou de son tuteur légal.",
          "3. Vendre est réservé aux personnes majeures selon la loi de leur pays, et jamais avant 18 ans (21 ans dans certains pays, par exemple au Cameroun ou au Gabon). La date de naissance du Vendeur est comparée à sa pièce d’identité lors de la vérification.",
          "4. Informations exactes. L’utilisateur fournit des informations exactes, complètes et à jour (nom, e-mail, téléphone, date de naissance, adresse de livraison). Un seul compte par personne, sauf autorisation de Kuetu Shop.",
          "5. Connexion. Vous vous connectez avec votre téléphone ou votre e-mail et un mot de passe, ou avec un compte Google, Facebook ou TikTok. Si l’e-mail de ce compte correspond à un compte Kuetu Shop existant, Kuetu Shop demande une preuve (code envoyé par e-mail ou mot de passe Kuetu Shop) avant de relier les deux. Kuetu Shop peut vous demander d’ajouter et de confirmer une adresse e-mail.",
          "6. Vérification des Vendeurs (KYC). Une boutique peut être publiée avant la vérification : elle s’affiche alors « non vérifiée ». La vérification d’identité donne le badge Boutique vérifiée et ses étoiles. Kuetu Shop peut demander une pièce d’identité, un justificatif d’adresse, des documents d’entreprise (RCCM, patente) ou faire une visite sur place.",
          "7. Kuetu Shop peut demander des informations supplémentaires lorsque c’est nécessaire à la vérification du compte, à la sécurité ou au respect de ses obligations légales, et limiter un compte (plafonds de paiement, retraits) tant que la vérification n’est pas terminée.",
          "8. Sécurité. L’utilisateur est responsable de la confidentialité de ses identifiants et codes de validation, et des activités faites depuis son compte. Il informe Kuetu Shop sans délai de toute utilisation qu’il soupçonne non autorisée. Toute action faite depuis le compte est réputée faite par son titulaire, sauf signalement préalable d’un vol ou d’un piratage."
        ]
      },
      {
        "title": "Article 5 – Catégories d’utilisateurs et rôle de Kuetu Shop",
        "body": [
          "5.1 Clients. Les Clients consultent les produits, passent des commandes, paient selon les moyens disponibles, suivent leurs livraisons, laissent des avis et peuvent publier un besoin (Je cherche).",
          "5.2 Vendeurs. Les Vendeurs ouvrent une boutique, publient des produits, gèrent les commandes reçues et peuvent utiliser les outils vendeur (outil Réduction, ShopDeal, ShopBoost, ShopPro, ShopCreator, Comptes connectés, stories). Ils restent responsables de leurs produits, de leurs descriptions, de leur conformité et de leurs obligations de vendeur (article 6 et Politique vendeur).",
          "5.3 Créateurs. Les Créateurs et artistes publient des vidéos, font des lives, peuvent recevoir des cadeaux et promouvoir des produits via ShopCreator (article 18).",
          "5.4 Livreurs. Les livraisons sont assurées par des Livreurs employés par Kuetu Shop SARL et, le cas échéant, par des partenaires logistiques autorisés. Les Livreurs respectent les procédures internes, prennent soin des colis et suivent les consignes de livraison et de sécurité.",
          "5.5 Rôle de Kuetu Shop. Kuetu Shop est un intermédiaire. Le contrat de vente est conclu directement entre le Vendeur et le Client ; Kuetu Shop n’est ni le vendeur, ni le fabricant, ni le propriétaire des produits (sauf les billets vendus selon l’article 20). Kuetu Shop fournit l’application, la mise en relation, le blocage du paiement avec le Prestataire de paiement, le QR de remise, la livraison lorsqu’elle est choisie, le niveau de confiance des boutiques et la médiation en cas de litige."
        ]
      },
      {
        "title": "Article 6 – Obligations du Vendeur",
        "body": [
          "Le Vendeur s’engage à :",
          "1. Vendre uniquement des produits qu’il possède ou qu’il est autorisé à vendre, dont la vente est légale dans le pays de vente et de livraison.",
          "2. Publier des annonces exactes et suffisamment détaillées : photos réelles, prix, état (neuf ou occasion), stock disponible, défauts connus, caractéristiques.",
          "3. Tenir le stock et les prix à jour et honorer toute commande qu’il a acceptée, au prix affiché ou au prix du ShopDeal accepté.",
          "4. Répondre aux messages et aux commandes dans les délais indiqués dans l’application (objectif : 10 minutes pour une réservation) et préparer le produit dans le délai annoncé.",
          "5. Respecter les droits des consommateurs et les règles applicables à ses produits.",
          "6. Ne jamais demander à un Client de payer hors de Kuetu Shop une commande passée ou négociée dans l’application, ni contourner la Commission.",
          "7. Respecter ses obligations légales et fiscales (immatriculation, patente, impôts, taxes), dont il reste seul responsable.",
          "8. Respecter la Politique d’utilisation et la Politique vendeur.",
          "9. Accepter le niveau de confiance affiché sur sa boutique : aucune étoile tant que la boutique n’est pas vérifiée, 3 étoiles une fois l’identité vérifiée, 5 étoiles pour une boutique vérifiée qui compte au moins 20 ventes et des réductions sur au moins 30 % de ses produits. Les avis, le respect des commandes et les sanctions peuvent aussi influencer la visibilité de la boutique."
        ]
      },
      {
        "title": "Article 7 – Obligations du Client",
        "body": [
          "Le Client s’engage à :",
          "1. Commander de bonne foi et payer le prix total affiché, frais de livraison compris s’il a choisi la livraison.",
          "2. Fournir une adresse exacte et un numéro de téléphone joignable, et être présent au lieu et à l’heure de remise convenus.",
          "3. Vérifier le produit avant de laisser scanner son QR de remise. Le scan vaut confirmation de réception conforme.",
          "4. Ne jamais partager son QR de remise avant d’avoir le produit en main.",
          "5. Laisser des avis honnêtes et ne pas abuser des procédures de litige ou de remboursement."
        ]
      },
      {
        "title": "Article 8 – Produits et comportements interdits",
        "body": [
          "Les produits, services, contenus et comportements interdits sont détaillés dans la Politique d’utilisation. Il est notamment interdit :",
          "• d’utiliser Kuetu Shop à des fins frauduleuses ou illégales ;",
          "• de publier ou vendre des produits interdits, contrefaits ou volés ;",
          "• de fournir sciemment de fausses informations ou d’usurper l’identité d’une autre personne ;",
          "• de porter atteinte à la sécurité ou au fonctionnement de la Plateforme ;",
          "• de harceler, menacer ou tromper d’autres utilisateurs, y compris en live ou en message ;",
          "• de contourner les mécanismes de sécurité ou de paiement ;",
          "• de porter atteinte aux droits de propriété intellectuelle de tiers ;",
          "• de créer de faux comptes, faux avis, faux abonnés ou faux rabais, ou de pratiquer l’auto-achat.",
          "Kuetu Shop peut retirer ou rendre inaccessible une annonce, une story, un live ou un message contraire aux CGU, aux règles de la Plateforme ou à la loi, sans préavis, et appliquer l’article 25."
        ]
      },
      {
        "title": "Article 9 – Prix, commission et frais",
        "body": [
          "1. Les prix sont fixés librement par le Vendeur, en dollars américains (USD), en francs congolais (CDF) ou dans la devise affichée, toutes taxes comprises le cas échéant.",
          "2. Le prix vert affiché est le prix facturé. L’ancien prix barré n’est jamais débité. Il est calculé par l’application à partir des prix réellement pratiqués avant la promotion (Politique vendeur).",
          "3. Avant la validation définitive, le Client voit le montant total : prix, frais de livraison lorsqu’ils sont connus, autres frais applicables.",
          "4. Commission. Kuetu Shop prélève une Commission sur chaque vente payée via Kuetu Shop, calculée sur le prix du produit (hors livraison) et retenue à la confirmation de remise, sur le montant versé au Vendeur. Aucune commission n’est prélevée sur une vente payée hors Kuetu Shop. Le taux de base est de 5 % ; il baisse avec le volume de ventes du mois de la boutique :",
          "| Jusqu’à 500 $ | 5 %",
          "| De 500 à 2 500 $ | 4,5 %",
          "| De 2 500 à 10 000 $ | 4 %",
          "| Plus de 10 000 $ | 3,5 %",
          "5. Réductions de commission. Les Vendeurs Platinum et Legend du programme ShopRewards paient 0,5 point de moins. Une promotion Standard donne 1 point de moins sur les 10 ventes suivantes (Politique vendeur).",
          "6. ShopCreator. Si le Vendeur a fixé une commission Créateur et que la vente vient du lien ou du live d’un Créateur, cette commission est aussi retenue sur le montant versé au Vendeur (article 18).",
          "7. Frais du Portefeuille. Les frais en vigueur sont affichés avant chaque opération :",
          "| Dépôt par Mobile Money | 5 % (frais du Prestataire de paiement inclus)",
          "| Retrait des gains de ventes (compartiment Ventes) | Gratuit",
          "| Retrait des Recharges ou des gains de livraison | 5 %",
          "| Envoi vers un autre compte Kuetu Shop | Gratuit",
          "| Envoi hors Kuetu Shop | 5 %",
          "| Montant minimum d’un dépôt ou d’un retrait | 5 $US ou 5 000 CDF",
          "8. Livraison. Kuetu Shop retient 10 % des frais de livraison.",
          "9. Services payants pour Vendeurs. ShopBoost et ShopPro sont facturés au tarif affiché au moment de l’achat (article 17).",
          "10. Kuetu Shop peut modifier ses tarifs, taux et frais en prévenant les utilisateurs concernés au moins 15 jours avant ; les commandes déjà passées restent au tarif d’origine."
        ]
      },
      {
        "title": "Article 10 – Paiement, portefeuille et solde bloqué",
        "body": [
          "1. Moyens de paiement. Le paiement se fait dans l’application, avant l’envoi : par Mobile Money (M-Pesa, Orange Money, Airtel Money) via CinetPay, ou avec le solde du Portefeuille. Le paiement en espèces à la livraison n’est pas proposé.",
          "2. Qui garde l’argent. Les paiements Mobile Money sont traités par le Prestataire de paiement. Kuetu Shop donne les instructions de blocage et de libération selon les CGU.",
          "3. Compartiments. Le Portefeuille garde séparément les Recharges (argent déposé, pour vos achats), les Ventes (gains de Vendeur et ShopCash) et les Livraisons (gains de Livreur), en USD et en CDF.",
          "4. Rechargement et retrait. L’utilisateur recharge son Portefeuille et retire son argent vers son numéro Mobile Money. Les frais (article 9) sont affichés avant l’opération.",
          "5. Blocage. À la commande, le montant total est débité et devient un Solde bloqué. Le Vendeur voit que la commande est payée mais ne peut pas encore retirer cet argent.",
          "6. Libération. Le Solde bloqué, moins la Commission, la commission Créateur éventuelle et les frais de livraison, est crédité au compartiment Ventes du Vendeur dès le scan du QR de remise ou la confirmation de réception. Si le Client ne confirme pas et n’ouvre pas de litige dans les 48 heures suivant une preuve de livraison valable, Kuetu Shop peut libérer le paiement au Vendeur.",
          "7. Échec de paiement. Une commande n’est validée qu’au statut affiché dans l’application. Un paiement échoué ou en attente ne crée pas de commande ; un montant débité à tort est restitué selon les délais du Prestataire de paiement. Le Client conserve la référence de transaction.",
          "8. Pas de trace, pas de protection. Un paiement fait hors Kuetu Shop (espèces, virement direct, Mobile Money hors application) ne laisse aucune preuve sur la Plateforme. Il n’ouvre droit ni au remboursement ni à la médiation Kuetu Shop.",
          "9. Contrôles. Pour lutter contre la fraude et le blanchiment, Kuetu Shop et le Prestataire de paiement peuvent appliquer des plafonds, demander des justificatifs, retarder ou bloquer une opération suspecte et la signaler aux autorités compétentes.",
          "10. Erreurs. Un montant crédité par erreur peut être repris par Kuetu Shop après information de l’utilisateur."
        ]
      },
      {
        "title": "Article 11 – Livraison et remise",
        "body": [
          "1. La remise se fait par retrait en boutique, en main propre au rendez-vous convenu, ou par livraison. La livraison est optionnelle : si elle est choisie, son devis s’ajoute au total avant le paiement.",
          "2. Kuetu Shop SARL organise les livraisons par ses Livreurs et, le cas échéant, par des partenaires logistiques autorisés. Le Client suit le Livreur sur la carte pendant la course.",
          "3. Les délais communiqués sont indicatifs sauf mention expresse contraire. Ils peuvent varier selon la destination, la disponibilité du produit, les contraintes logistiques et les formalités douanières.",
          "4. International. Pour une commande livrée hors de RDC, des droits, taxes ou frais d’importation peuvent être dus selon le pays de destination. Avant la validation, l’application indique qui doit les payer et, s’ils sont connus, leur montant. Le Vendeur s’assure que le produit peut être exporté et importé légalement.",
          "5. À la remise, le Client contrôle le produit, puis le Vendeur ou le Livreur scanne son QR de remise. Après le scan, la remise est considérée comme conforme, sauf vice caché signalé selon l’article 12.",
          "6. La preuve de livraison est le scan du QR ou, à défaut, une autre preuve numérique enregistrée dans l’application (code, photo autorisée, horodatage, position). Une déclaration verbale ne suffit pas.",
          "7. Kuetu Shop répond du colis confié à ses Livreurs, de la collecte jusqu’à la remise ou au retour, dans la limite de la valeur de la commande. Le risque passe au Client au moment du scan."
        ]
      },
      {
        "title": "Article 12 – Annulation, retour, échange et remboursement",
        "body": [
          "Les remboursements concernent les commandes payées via Kuetu Shop. Ils sont crédités sur le Portefeuille du Client ou sur le moyen de paiement d’origine, selon les possibilités du Prestataire de paiement. Une commande ne peut plus être annulée dans l’application une fois le QR scanné ou la réception en cours de confirmation.",
          "| Le Client annule avant que le Vendeur confirme | Remboursement intégral",
          "| Le Vendeur annule, n’a plus le stock ou change le prix | Remboursement intégral ; effet sur la visibilité de la boutique",
          "| Produit non remis dans le délai annoncé | Le Client peut annuler : remboursement intégral",
          "| Le Client annule après confirmation ou est absent au rendez-vous | Remboursement moins les frais de livraison déjà engagés ; absences répétées suivies",
          "| Produit refusé avant le scan car non conforme à l’annonce | Pas de scan, ouverture d’un litige, remboursement ou échange si la non-conformité est confirmée",
          "| Vice caché découvert après le scan | Signalement dans les 48 heures avec photos ; médiation selon l’article 13",
          "| Kuetu Shop accorde le remboursement après la remise | Prix du produit remboursé en entier. Frais de livraison remboursés seulement si le Livreur n’a jamais récupéré le produit",
          "| Paiement hors Kuetu Shop | Aucun remboursement ni médiation Kuetu Shop",
          "• Délai de remboursement : 3 jours ouvrables après la décision, hors délai propre au Prestataire de paiement.",
          "• Retours et échanges : le produit est retourné dans son état d’origine. Après la remise et la vérification de l’article, les frais de transport d’un retour ou d’une nouvelle livraison sont à la charge du Client, sauf accord contraire du Vendeur. Un Vendeur peut proposer un échange au lieu d’un remboursement si le Client l’accepte.",
          "• Produits exclus du retour, sauf défaut : denrées périssables, produits d’hygiène ouverts, produits personnalisés, billets (article 20).",
          "• Le remboursement d’une somme déjà versée au Vendeur est repris sur son Portefeuille, avec le ShopCash et les ShopPoints liés à cette vente. Si son Portefeuille ne couvre pas cette somme, le Client est remboursé automatiquement dès qu’elle est disponible. D’ici là, les retraits, les transferts et les nouvelles précommandes du Vendeur sont bloqués. Après 7 jours, ses boutiques sont suspendues jusqu’au remboursement.",
          "• Ces règles ne privent pas le Client des droits que lui donne la loi applicable ; une disposition légale impérative l’emporte."
        ]
      },
      {
        "title": "Article 13 – Litiges entre utilisateurs",
        "body": [
          "1. Ouverture. Le Client ou le Vendeur signale le problème depuis la commande, avec une description et des preuves (photos, messages, reçus). Tant qu’un litige est ouvert, le Solde bloqué reste bloqué. Si le produit n’est pas conforme, le Client ne confirme pas la réception.",
          "2. Échange. Les parties ont 48 heures pour trouver un accord dans la messagerie de l’application.",
          "3. Médiation Kuetu Shop. Sans accord, le Client ou le Vendeur contacte le support (Aide et guide, ou ShipShop@klambocore.com). Kuetu Shop examine les preuves disponibles sur la Plateforme (statuts, horodatages, QR, messages, photos) et décide sous 7 jours : libération au Vendeur, remboursement total ou partiel au Client. Après la remise, le remboursement suit les règles de l’article 12. Seuls les échanges et paiements faits dans l’application servent de preuve.",
          "4. Portée. La décision de Kuetu Shop règle l’utilisation du Solde bloqué ou, après la remise, le remboursement du Client. Elle n’empêche pas une partie de saisir le juge compétent (article 27).",
          "5. Abus. Les litiges abusifs ou de mauvaise foi peuvent entraîner les mesures de l’article 25."
        ]
      },
      {
        "title": "Article 14 – Je cherche (ShopNeeds)",
        "body": [
          "1. Un Client publie gratuitement un besoin (photo, budget, quartier) ; les Vendeurs y répondent par une offre (prix, délai, photos).",
          "2. Accepter une offre avec paiement Kuetu Shop crée une commande identique à une vente boutique : Solde bloqué, QR à la remise, Commission à la confirmation. Les articles 9 à 13 s’appliquent.",
          "3. Sans paiement Kuetu Shop (espèces, virement direct), il n’y a pas de preuve sur la Plateforme : ni remboursement ni litige Kuetu Shop.",
          "4. La livraison est optionnelle ; si elle est choisie, son devis s’ajoute au total.",
          "5. Les besoins publiés servent aussi, de façon agrégée et sans identifier le Client, à montrer aux Vendeurs les demandes de leur catégorie.",
          "6. La Politique d’utilisation s’applique aux besoins publiés comme aux offres."
        ]
      },
      {
        "title": "Article 15 – ShopDeal (offres à prix négocié)",
        "body": [
          "1. Un ShopDeal est une offre qu’un Vendeur envoie à un Client dans la messagerie, pour un produit de sa boutique. Il indique le prix unitaire négocié, la quantité, les frais de livraison éventuels, le total, une note et, le cas échéant, une date d’expiration.",
          "2. Le prix négocié ne dépasse jamais le prix public du produit au moment de l’offre. Ce prix public est enregistré avec l’offre et ne change plus.",
          "3. Le Client peut accepter, refuser ou faire une contre-proposition ; le Vendeur peut y répondre. Le Vendeur peut annuler une offre tant qu’elle n’est pas payée. Une offre expirée ne peut plus être payée.",
          "4. L’offre est personnelle : seul le Client destinataire peut la payer, par le lien sécurisé Kuetu Shop. Un ShopDeal payé sur un produit en stock devient aussitôt une commande normale : Solde bloqué, QR de remise, Commission. Les articles 9 à 13 s’appliquent. La précommande suit les points 6 à 9.",
          "5. Négocier dans l’application puis payer en dehors est interdit et n’ouvre aucune protection (article 10.8).",
          "6. Précommande. Seule une boutique vérifiée (identité du Vendeur contrôlée et approuvée par Kuetu Shop) et autorisée par Kuetu Shop peut proposer un ShopDeal en précommande, pour un produit pas encore en stock.",
          "7. Le Client paie le prix du produit à l’avance. Ce montant n’est pas bloqué jusqu’à la remise : dès le paiement, il est versé au Vendeur, moins la Commission, sur son Portefeuille, pour lui permettre de se procurer ou de fabriquer le produit. La date de disponibilité indiquée est une estimation, pas un engagement de délai ; le Vendeur informe le Client de tout retard.",
          "8. La commande de remise n’est créée que lorsque le colis est prêt : le Client choisit alors le retrait en boutique ou la livraison. Les frais de livraison sont calculés à ce moment, présentés au Client et payés séparément ; le produit n’est jamais facturé deux fois.",
          "9. Si le produit est indisponible, ou si le Vendeur accepte une demande d’annulation faite avant la remise, la somme versée au Vendeur est reprise sur son Portefeuille et le Client est remboursé de l’intégralité du prix payé dans son Portefeuille. Si le Portefeuille du Vendeur ne couvre pas cette somme, l’annulation est enregistrée et le remboursement du Client est mis en attente : le Vendeur dispose de 7 jours pour recharger son Portefeuille. Pendant ce délai, ses retraits, ses transferts et ses nouvelles précommandes sont bloqués. Dès que son Portefeuille couvre la somme, le Client est remboursé automatiquement. Passé ce délai, les boutiques du Vendeur sont suspendues jusqu’au remboursement du Client, sans préjudice des autres mesures prévues à l’article 25 et des recours du Client. Après la remise, les articles 9 à 13 s’appliquent."
        ]
      },
      {
        "title": "Article 16 – Promotions, outil Réduction et ShopRewards",
        "body": [
          "1. Seules les promotions créées via l’outil Réduction sont des promotions officielles. Un simple changement de prix n’en est pas une et n’ouvre aucune récompense.",
          "2. Le programme ShopRewards récompense ces promotions par des ShopPoints, du ShopCash et une mise en avant gratuite, selon le barème de la Politique vendeur.",
          "3. ShopCash. Le ShopCash vaut 10 % du montant de la réduction. Il est crédité au compartiment Ventes du Vendeur seulement quand le Client confirme la réception. Exemple : un produit à 100 $ vendu avec 20 % de réduction ; le Client paie 80 $ ; le Vendeur reçoit 2 $ de ShopCash à la remise.",
          "4. ShopPoints. Les ShopPoints font monter la boutique de palier (Bronze, Silver, Gold, Platinum, Legend) et donnent des badges et des avantages de commission. Ils n’ont pas de valeur en argent, ne sont ni retirables ni cessibles.",
          "5. Abus. Faux rabais (prix gonflé avant la promotion), auto-achat, commandes fictives et fraudes entraînent, selon la gravité : reprise du ShopCash et des ShopPoints (clawback), suspension de la promotion ou du compte. Une commande annulée ou remboursée entraîne toujours la reprise du ShopCash et des ShopPoints liés.",
          "6. Kuetu Shop peut modifier ou arrêter le programme en prévenant les Vendeurs ; le ShopCash déjà crédité reste acquis, sauf clawback.",
          "7. Il n’y a pas encore de cashback pour les Clients."
        ]
      },
      {
        "title": "Article 17 – ShopBoost et ShopPro",
        "body": [
          "1. ShopBoost. Le Vendeur peut payer pour mettre un produit en avant dans le fil « Pour toi » d’une zone (ville, commune, quartier ou avenue). Le produit apparaît environ une carte sur six, avec la mention « Sponsorisé ». Le Vendeur voit le nombre de vues et de clics.",
          "2. Le prix d’un ShopBoost dépend de sa durée (de 1 jour à 1 an, tarifs affichés dans l’application et dans la Politique vendeur). Il est débité du Portefeuille du Vendeur, dans la devise de la boutique. Racheter un pack pour la même zone prolonge la mise en avant.",
          "3. Kuetu Shop peut refuser ou arrêter un ShopBoost pour un produit contraire aux règles. Un ShopBoost n’est pas remboursable une fois la diffusion commencée et ne garantit aucune vente.",
          "4. ShopPro. ShopPro est un abonnement optionnel de 10 $US pour 30 jours, débité du Portefeuille du Vendeur et prolongeable. Il donne des outils de productivité étendus (rapports et analyses). Il n’est nécessaire ni pour vendre, ni pour être visible."
        ]
      },
      {
        "title": "Article 18 – ShopCreator, lives, cadeaux et badges",
        "body": [
          "1. ShopCreator. Le Vendeur peut fixer, pour un produit, une commission Créateur de 0 à 50 % du prix ; à 0 %, le produit ne donne aucune commission. Un Créateur partage le lien du produit ou, avec l’accord du Vendeur, présente ses produits en live. Si la vente vient de ce lien ou de ce live, la commission est retenue sur le montant versé au Vendeur à la confirmation de remise et créditée au Créateur. En acceptant un Créateur, le Vendeur fixe avec lui une part convenue, de 1 à 50 % du prix : elle remplace la commission du produit pour toutes les ventes venues des liens et des lives de ce Créateur. Le Vendeur peut fixer un taux différent, de 0 à 50 %, pour ses produits en promotion ; ce taux est le même pour tous les Créateurs, avec ou sans accord. Le taux appliqué est celui en vigueur au paiement de la commande : un changement ne vaut que pour les commandes suivantes. Si l’accord prend fin, les liens du Créateur reprennent la commission du produit. Aucune commission n’est due sur une commande annulée ou remboursée.",
          "2. Lives. Les Vendeurs et les Créateurs présentent des produits en direct ; le Client peut acheter sans quitter le live. Un achat fait pendant un live suit les mêmes règles qu’un achat boutique. Kuetu Shop peut interrompre un live contraire aux règles.",
          "3. Cadeaux. Pendant un live, ou à un compte Influenceur, un utilisateur peut envoyer un cadeau virtuel payé avec son Portefeuille : Spark (0,10 $US), Boost (0,50 $US), Crown (2 $US) ou un montant libre. Le Créateur reçoit 70 % du montant ; le reste revient à Kuetu Shop et à ses programmes communautaires. Un cadeau est un don : il ne donne droit à aucun produit et n’est pas remboursable, sauf fraude ou erreur technique.",
          "4. Badges. Le badge Actif est attribué chaque mois aux comptes qui ont au moins 12 jours d’activité et 20 interactions sur 30 jours. Le badge Influenceur est attribué aux comptes qui ont au moins 2 000 abonnés et une identité vérifiée ; il ouvre les cadeaux hors live et la publicité rémunérée. Une sanction grave dans les 30 derniers jours retire ces badges.",
          "5. Challenges et missions. Kuetu Shop et ses partenaires proposent des challenges et des missions (par exemple visiter des boutiques, partager un produit). Les règles et les récompenses sont indiquées dans chaque challenge. La triche entraîne la perte des récompenses.",
          "6. Contenus sponsorisés. Les contenus payés par un Vendeur ou une marque partenaire (ShopBoost, campagnes en story, challenge ou fil) portent la mention « Sponsorisé »."
        ]
      },
      {
        "title": "Article 19 – Stories et comptes connectés",
        "body": [
          "1. Stories. Les Vendeurs peuvent publier des stories. Une story reste visible 72 heures, puis elle est supprimée automatiquement.",
          "2. Comptes connectés. Le Vendeur peut connecter ses comptes Google, TikTok, TikTok Shop, Facebook, Facebook Business, Instagram Business ou Google Merchant pour se connecter, importer ses produits et ses médias dans sa boutique, ou les synchroniser.",
          "3. Le Vendeur n’importe que des contenus dont il détient les droits. Les conditions de la plateforme d’origine s’appliquent aussi. Kuetu Shop n’accède qu’aux informations autorisées par le Vendeur ; les jetons d’accès sont chiffrés.",
          "4. Le Vendeur peut déconnecter un compte à tout moment depuis Comptes connectés. Certains connecteurs dépendent d’une validation par la plateforme concernée et peuvent ne pas être disponibles."
        ]
      },
      {
        "title": "Article 20 – Billets d’événements",
        "body": [
          "1. Kuetu Shop peut vendre des billets pour un artiste ou une organisation, à sa demande. Cette vente est opérée uniquement par la direction ou un administrateur de Kuetu Shop, au nom et pour le compte de l’Organisateur.",
          "2. L’Organisateur reste seul responsable de l’événement : tenue, contenu, sécurité, autorisations, horaires et accès.",
          "3. Une commission (pourcentage ou montant fixe, convenue avec l’Organisateur) est prélevée à l’achat et créditée au compte de revenu Kuetu Shop. Le solde revient à l’Organisateur après le début de l’événement.",
          "4. Chaque billet porte un QR qui donne un accès unique. Il se trouve dans Profil > Mes billets. Copier, falsifier ou revendre un billet à plusieurs personnes est interdit.",
          "5. Le billet n’est pas remboursable, sauf demande examinée par Kuetu Shop ou annulation de l’événement. En cas d’annulation, le prix est remboursé sur le Portefeuille du Client. En cas de report, le billet reste valable pour la nouvelle date, ou le Client peut demander un remboursement dans le délai annoncé.",
          "6. Après le scan du QR à l’entrée, aucun remboursement individuel n’est possible."
        ]
      },
      {
        "title": "Article 21 – Assistant, recommandations et modération automatique",
        "body": [
          "1. Assistant Kuetu Shop. L’assistant répond aux questions sur Kuetu Shop et cherche des produits dans le catalogue. Ses réponses sont informatives : il ne peut ni passer, ni annuler, ni rembourser une commande, et seules les CGU et les informations affichées au moment de l’achat engagent Kuetu Shop.",
          "2. Recommandations personnalisées. Le fil et la recherche ne sont personnalisés à partir de votre activité (vues, j’aime, abonnements, recherches, paniers, achats, besoins publiés) que si vous l’avez accepté. Vous changez ce choix à tout moment dans Profil > Paramètres > Confidentialité.",
          "3. Modération automatique. Les photos et vidéos publiées sont analysées automatiquement pour détecter les contenus interdits ; un contenu peut être bloqué avant ou après sa publication. Vous pouvez contester une décision auprès du support : une personne de l’équipe Kuetu Shop la réexamine.",
          "4. Filtres AR. Les filtres de réalité augmentée (chapeaux, lunettes…) utilisent la caméra de votre appareil pendant leur utilisation."
        ]
      },
      {
        "title": "Article 22 – Responsabilité",
        "body": [
          "1. Kuetu Shop met en œuvre des moyens raisonnables pour assurer le fonctionnement et la sécurité de la Plateforme, sous réserve des interruptions de maintenance, des incidents techniques et des événements qui échappent raisonnablement à son contrôle.",
          "2. Kuetu Shop n’est pas responsable : de la qualité, de la conformité ou de la légalité des produits des Vendeurs ; des transactions payées hors Kuetu Shop ; des contenus publiés par les utilisateurs, y compris en live ; des pannes de réseau, d’électricité, des opérateurs, du Prestataire de paiement ou des plateformes connectées via Comptes connectés ; des cas de force majeure.",
          "3. Les Vendeurs restent responsables des produits qu’ils proposent et des informations qu’ils publient. Chaque utilisateur est responsable de l’exactitude des informations qu’il communique et garantit Kuetu Shop contre toute réclamation d’un tiers causée par son non-respect des CGU ou de la loi.",
          "4. Lorsqu’elle est engagée, la responsabilité de Kuetu Shop envers un utilisateur est limitée au montant de la commande concernée ou, pour un Vendeur, aux commissions perçues sur les 3 derniers mois. Cette limite ne s’applique pas en cas de faute lourde ou intentionnelle de Kuetu Shop.",
          "5. Aucune disposition des CGU n’a pour objet d’exclure ou de limiter une responsabilité qui ne peut légalement être exclue ou limitée."
        ]
      },
      {
        "title": "Article 23 – Propriété intellectuelle et contenus",
        "body": [
          "1. Les éléments de Kuetu Shop SARL (nom, marque, logo, mascotte renard, noms de services listés dans les Mentions légales, interface, textes, éléments graphiques, code) sont protégés. Toute utilisation sans autorisation écrite est interdite.",
          "2. L’utilisateur garde la propriété de ses photos, vidéos, stories, lives et textes. Il garantit en détenir les droits, y compris l’accord des personnes reconnaissables qui y apparaissent.",
          "3. En publiant sur Kuetu Shop, l’utilisateur accorde à Kuetu Shop une licence gratuite et non exclusive, pour le monde entier, pendant la durée de publication plus 12 mois, pour afficher, adapter (format, compression) et diffuser ces contenus dans l’application, sur le site et dans la promotion de Kuetu Shop. L’utilisateur peut demander le retrait d’un contenu des supports promotionnels futurs.",
          "4. Tout titulaire de droits peut signaler une contrefaçon à ShipShop@klambocore.com ; Kuetu Shop retire le contenu en cause après vérification."
        ]
      },
      {
        "title": "Article 24 – Données personnelles",
        "body": [
          "Kuetu Shop traite les données personnelles conformément au Code du numérique de la RDC (ordonnance-loi n° 23/010 du 13 mars 2023) et aux lois des autres pays concernés. Les données collectées, les finalités, les destinataires, les transferts internationaux, les durées de conservation et vos droits sont décrits dans la Politique de confidentialité, qui fait partie des CGU. Kuetu Shop ne vend jamais vos données."
        ]
      },
      {
        "title": "Article 25 – Suspension, fermeture et suppression de compte",
        "body": [
          "1. En cas de fraude, d’abus, de risque pour la sécurité, de manquement aux CGU ou d’obligation légale, Kuetu Shop peut, selon la gravité : avertir, retirer un contenu, baisser la visibilité de la boutique, retirer un badge, suspendre une promotion ou un ShopBoost, reprendre des récompenses, bloquer temporairement les retraits, restreindre, suspendre ou fermer le compte. Le barème figure dans la Politique d’utilisation.",
          "2. Lorsque c’est approprié et légalement possible, Kuetu Shop informe l’utilisateur du motif et du moyen de contester, et lui laisse 7 jours pour s’expliquer, sauf urgence (fraude, sécurité, demande des autorités).",
          "3. En cas de fermeture, les commandes en cours sont terminées ou remboursées. Le solde disponible du Portefeuille est restitué à son titulaire, sauf montants retenus pour un litige, une fraude ou une demande légale.",
          "4. L’utilisateur peut supprimer son compte à tout moment : dans l’application ou sur le site (Profil > Paramètres > Compte > Supprimer mon compte, aussi accessible depuis Confidentialité), via la page publique https://shipshop.klambocore.com/legal/suppression-donnees, ou en écrivant à ShipShop@klambocore.com. Les commandes en cours, les litiges et le solde du Portefeuille doivent être réglés avant. Certaines données sont conservées pendant une durée limitée pour des obligations légales, comptables, la prévention de la fraude ou la gestion des litiges (voir la Politique de confidentialité)."
        ]
      },
      {
        "title": "Article 26 – Modification des CGU",
        "body": [
          "Kuetu Shop peut mettre à jour les CGU pour tenir compte de l’évolution des services ou de la réglementation. Les modifications importantes sont annoncées dans l’application au moins 15 jours avant leur entrée en vigueur, sauf changement imposé par la loi. Lorsque la loi l’exige, une nouvelle acceptation est demandée. Sinon, continuer à utiliser Kuetu Shop après cette date vaut acceptation. L’utilisateur qui refuse peut supprimer son compte."
        ]
      },
      {
        "title": "Article 27 – Droit applicable et litiges",
        "body": [
          "Les CGU sont soumises au droit de la République démocratique du Congo et aux Actes uniformes OHADA, sous réserve des dispositions impératives qui protègent l’utilisateur dans son pays de résidence.",
          "En cas de difficulté avec Kuetu Shop, l’utilisateur contacte d’abord le support (ShipShop@klambocore.com) pour une solution amiable dans les 30 jours. À défaut, le Tribunal de commerce de Kinshasa/Gombe est compétent pour les litiges entre professionnels ; pour un utilisateur non professionnel, les juridictions compétentes selon les règles applicables."
        ]
      },
      {
        "title": "Article 28 – Dispositions diverses",
        "body": [
          "Si une clause des CGU est jugée nulle, les autres restent valables. Le fait pour Kuetu Shop de ne pas appliquer une clause ne vaut pas renonciation. Les CGU sont rédigées en français ; en cas de traduction (lingala, anglais, portugais), la version française fait foi. Les enregistrements de l’application (horodatages, scans, messages) font preuve entre les parties, sauf preuve contraire."
        ]
      },
      {
        "title": "Article 29 – Contact",
        "body": [
          "Kuetu Shop SARL · E-mail : ShipShop@klambocore.com · E-mail secondaire : contact@klambocore.com · Siège : Kinshasa, RDC"
        ]
      }
    ]
  },
  "utilisation": {
    "slug": "utilisation",
    "title": "Politique d’utilisation",
    "label": "Politique d’utilisation",
    "intro": "Cette politique dit ce qui est permis et interdit sur Kuetu Shop, et ce qui se passe en cas d’abus. Elle fait partie des Conditions générales d’utilisation (CGU) et s’applique aux Clients, aux Vendeurs, aux Créateurs et aux Livreurs. Les mots propres à Kuetu Shop (ShopDeal, ShopRewards, ShopBoost…) sont expliqués dans le Lexique Kuetu Shop.",
    "version": "1.2",
    "updatedAt": "2026-12-29",
    "sections": [
      {
        "title": "1. Règles de base",
        "body": [
          "1. Un compte, une personne. Utilisez votre vraie identité, votre vraie date de naissance et votre vrai numéro. Pas de faux comptes, pas de compte au nom d’un autre, pas de revente de compte.",
          "2. Respect. Pas d’insultes, de menaces, de harcèlement, de tromperie, de propos haineux (ethnie, religion, origine, sexe, handicap), ni de spam dans les messages, les commentaires, les stories, les vidéos ou les lives.",
          "3. Annonces honnêtes. Photos réelles du produit vendu, prix exact, état (neuf ou occasion), stock disponible et défauts connus. Une annonce par produit, sans doublon.",
          "4. Payer dans l’application. Une commande passée ou négociée dans Kuetu Shop se paie via Kuetu Shop. Il est interdit de demander à un Client de payer ailleurs pour éviter la commission. Un paiement hors Kuetu Shop (espèces, virement direct) ne laisse aucune trace : ni remboursement ni litige Kuetu Shop.",
          "5. QR de remise. Le Client vérifie le produit avant de laisser scanner son QR. Ne partagez jamais votre QR avant d’avoir le produit en main.",
          "6. Sécurité du compte. Utilisez un mot de passe robuste et unique. Ne communiquez jamais vos identifiants, vos codes de validation ou votre code Mobile Money. Personne chez Kuetu Shop ne vous les demandera.",
          "7. Sécurité de la Plateforme. Il est interdit de pirater, perturber, copier massivement (scraping) ou contourner les mécanismes de sécurité ou de paiement de Kuetu Shop.",
          "8. Droits sur les contenus. Publiez seulement des photos, vidéos et musiques que vous avez le droit d’utiliser, avec l’accord des personnes reconnaissables. Ne copiez pas les photos, textes ou marques d’autrui."
        ]
      },
      {
        "title": "2. Produits, services et contenus interdits",
        "body": [
          "Cette liste n’est pas complète : tout ce que la loi du pays de vente ou de livraison interdit est aussi interdit sur Kuetu Shop.",
          "• armes, munitions, explosifs et leurs pièces ;",
          "• drogues, stupéfiants, médicaments sur ordonnance et produits pharmaceutiques sans autorisation ;",
          "• produits contrefaits, copiés ou portant une marque sans autorisation ;",
          "• produits volés, d’origine douteuse ou réservés (minerais non tracés, ivoire, espèces protégées) ;",
          "• aliments périmés ou produits dangereux pour la santé ;",
          "• produits dont l’exportation ou l’importation est interdite dans le pays de livraison ;",
          "• contenus pornographiques, violents, haineux, ou exploitant des mineurs ;",
          "• services financiers, jeux d’argent ou loteries non autorisés ;",
          "• documents officiels, comptes ou données personnelles d’autrui ;",
          "• animaux vivants, sauf catégorie autorisée par Kuetu Shop.",
          "La liste des catégories autorisées est publiée dans l’application et peut évoluer. Kuetu Shop retire sans préavis toute annonce interdite."
        ]
      },
      {
        "title": "3. Prix, promotions et avis",
        "body": [
          "• Le prix vert affiché est le prix facturé. L’ancien prix barré n’est jamais débité. Il est calculé par l’application à partir des prix pratiqués les 14 jours précédents : remonter un prix juste avant une promotion ne change pas le prix barré.",
          "• Seules les promotions créées via l’outil Réduction ouvrent des récompenses ShopRewards. Un simple changement de prix n’en ouvre pas.",
          "• Sont interdits : les faux rabais (prix barré gonflé), l’auto-achat (acheter ses propres produits ou les faire acheter par un proche ou un second compte) et les commandes fictives.",
          "• Une réduction de plus de 70 % est vérifiée par Kuetu Shop avant toute récompense.",
          "• Un avis décrit une vraie commande. Les faux avis, les avis achetés et les avis laissés sur sa propre boutique sont interdits.",
          "• Un Vendeur ne peut pas menacer ou payer un Client pour changer son avis."
        ]
      },
      {
        "title": "4. Messages et ShopDeal",
        "body": [
          "• Les échanges avec un Vendeur restent dans la messagerie Kuetu Shop : c’est plus sûr et c’est la seule preuve en cas de litige.",
          "• Un prix négocié s’envoie par un ShopDeal. Il est interdit d’envoyer un lien de paiement externe, un numéro Mobile Money personnel ou des coordonnées bancaires pour payer une commande.",
          "• Pas de relance insistante, pas de pression, pas de message groupé non sollicité.",
          "• Le prix d’un ShopDeal ne dépasse jamais le prix public du produit."
        ]
      },
      {
        "title": "5. Je cherche (ShopNeeds)",
        "body": [
          "• Publiez un vrai besoin. Répondez avec une vraie offre (photos réelles, prix, délai).",
          "• Une offre acceptée avec paiement Kuetu Shop devient une commande normale : solde bloqué, QR à la remise, commission.",
          "• Pas de besoin publié pour faire de la publicité, ni d’offre sans rapport avec le besoin."
        ]
      },
      {
        "title": "6. Lives, stories et vidéos",
        "body": [
          "• En live, les règles des sections 1 à 3 s’appliquent : pas de produit interdit, pas de prix trompeur, pas de demande de paiement hors application.",
          "• Pas de mise en danger, d’actes violents, de nudité ou de contenu choquant. Un mineur ne peut pas apparaître dans un contenu à caractère sexuel ou dangereux.",
          "• Les stories durent 72 heures ; elles respectent les mêmes règles que les autres publications.",
          "• Les cadeaux sont des dons volontaires. Il est interdit de promettre un produit, un service ou un remboursement en échange d’un cadeau, d’acheter des cadeaux pour soi avec un autre compte, ou d’utiliser les cadeaux pour transférer de l’argent.",
          "• Il est interdit d’acheter des abonnés, des j’aime ou des vues, ou de gonfler son activité pour obtenir un badge."
        ]
      },
      {
        "title": "7. ShopCreator et contenus sponsorisés",
        "body": [
          "• Un Créateur présente honnêtement les produits qu’il promeut et indique clairement qu’il touche une commission (par exemple « lien partenaire »).",
          "• Il est interdit de générer de faux clics ou de fausses commandes, de passer commande par son propre lien, ou de publier un lien ShopCreator en spam.",
          "• Un produit mis en avant par ShopBoost ou par une campagne partenaire respecte toutes les règles de cette politique ; il porte la mention « Sponsorisé »."
        ]
      },
      {
        "title": "8. Comptes connectés et contenus importés",
        "body": [
          "• N’importez que vos propres produits, photos et vidéos, depuis des comptes qui vous appartiennent.",
          "• Les produits importés respectent les règles de Kuetu Shop, même s’ils étaient acceptés sur la plateforme d’origine."
        ]
      },
      {
        "title": "9. Billets et challenges",
        "body": [
          "• Un QR de billet donne un seul accès. Copier, falsifier ou revendre un billet à plusieurs personnes est interdit.",
          "• Seuls la direction et les administrateurs Kuetu Shop publient des billets, à la demande d’un artiste ou d’une organisation.",
          "• Dans un challenge ou une mission, la triche (faux comptes, fausses interactions, contenus copiés) entraîne la perte des récompenses."
        ]
      },
      {
        "title": "10. Livraison",
        "body": [
          "• Le Client donne une adresse exacte et un numéro joignable.",
          "• Les Livreurs suivent les procédures internes, prennent soin des colis, ne les ouvrent pas et n’utilisent les coordonnées et la position des Clients que pour la livraison.",
          "• Un incident de course se signale dans l’espace Livreur (« Signaler un incident »)."
        ]
      },
      {
        "title": "11. Signalement, modération et sanctions",
        "body": [
          "Tout utilisateur connecté peut signaler un contenu avec le bouton « Signaler » (icône drapeau) : sur la fiche d’un produit, la page d’une boutique, une story, un live, un commentaire (lien « Signaler » sous le commentaire), une conversation ou une demande « Je cherche ». Il choisit un motif (mineur en danger, contenu sexuel, violence, haine ou harcèlement, arnaque, produit interdit, contrefaçon, usurpation, atteinte à ses droits, données personnelles, spam, autre) et peut ajouter des précisions. Il est aussi possible d’écrire à ShipShop@klambocore.com. Kuetu Shop examine chaque signalement, traite en priorité ceux qui concernent des mineurs, un contenu sexuel ou des violences, et ne révèle pas l’identité de la personne qui signale. Le contenu peut être masqué ou supprimé et le compte suspendu selon le barème ci-dessous.",
          "Les photos et vidéos sont aussi analysées automatiquement pour détecter les contenus interdits. Un contenu peut être bloqué automatiquement ; vous pouvez contester auprès du support, et une personne de l’équipe réexamine la décision.",
          "Les sanctions dépendent de la gravité et de la répétition :",
          "| Légère | Exemples : Annonce incomplète, doublon, réponse lente, absence à un rendez-vous | Mesures possibles : Avertissement, retrait de l’annonce, baisse de visibilité",
          "| Moyenne | Exemples : Prix ou stock non respecté, annulations répétées, demande de paiement hors application, faux avis, spam | Mesures possibles : Baisse de visibilité, suspension de promotion ou de ShopBoost, retrait d’un badge, suspension temporaire du compte",
          "| Grave | Exemples : Faux rabais, auto-achat, commandes fictives, faux abonnés, triche aux challenges, fraude aux cadeaux ou à ShopCreator | Mesures possibles : Reprise des récompenses (clawback), suspension de promotion ou du compte, retrait des badges",
          "| Très grave | Exemples : Fraude, arnaque, contrefaçon, produit interdit, menaces, usurpation d’identité, contenu exploitant des mineurs, atteinte à la sécurité de la Plateforme | Mesures possibles : Fermeture définitive, blocage des retraits le temps de l’enquête, signalement aux autorités",
          "Sauf urgence (fraude, sécurité, demande des autorités), Kuetu Shop informe l’utilisateur du motif et du moyen de contester, et lui laisse 7 jours pour s’expliquer. Les détails juridiques (fermeture de compte, solde du portefeuille, recours) figurent à l’article 25 des CGU."
        ]
      }
    ]
  },
  "confidentialite": {
    "slug": "confidentialite",
    "title": "Politique de confidentialité",
    "label": "Confidentialité",
    "intro": "Kuetu Shop SARL (« Kuetu Shop », « nous ») protège les données personnelles des utilisateurs de son application et de son site. Cette politique explique quelles données sont traitées, pourquoi, avec qui elles sont partagées, combien de temps elles sont gardées et comment exercer vos droits.",
    "version": "1.2",
    "updatedAt": "2026-12-29",
    "sections": [
      {
        "title": "1. Responsable du traitement",
        "body": [
          "• Responsable du traitement : Kuetu Shop SARL",
          "• Adresse du siège : Kinshasa, République démocratique du Congo",
          "• Contact données personnelles : ShipShop@klambocore.com · contact secondaire : contact@klambocore.com",
          "• Cadre légal : Code du numérique de la RDC (ordonnance-loi n° 23/010 du 13 mars 2023) et, pour les utilisateurs d’autres pays, les lois de protection des données qui s’y appliquent."
        ]
      },
      {
        "title": "2. Données traitées",
        "body": [
          "Les données réellement traitées dépendent des fonctions que vous utilisez.",
          "# Compte et contact",
          "• nom, nom d’utilisateur, photo de profil, adresse e-mail, numéro de téléphone ;",
          "• date de naissance et pays, pour vérifier l’âge requis (article 10) ;",
          "• adresse et informations de livraison, commune ou ville ;",
          "• mot de passe (enregistré sous forme chiffrée), langue, thème et informations de sécurité du compte (sessions, journaux de connexion).",
          "# Connexion avec Google, Facebook ou TikTok",
          "• l’identifiant du compte, le nom, la photo et, s’il est fourni, l’e-mail et son statut de vérification. Kuetu Shop ne reçoit jamais votre mot de passe Google, Facebook ou TikTok.",
          "# Vérification des Vendeurs",
          "• pièce d’identité, justificatif d’adresse, documents d’entreprise (RCCM, patente), photo de la boutique.",
          "# Commandes, messages et activité",
          "• historique et détails des commandes, statuts, scans de QR de remise, reçus ;",
          "• messages échangés dans l’application, offres ShopDeal et contre-propositions ;",
          "• besoins et offres « Je cherche » ;",
          "• annonces, photos, vidéos, stories, lives, commentaires, avis ;",
          "• abonnements, j’aime, cadeaux envoyés et reçus, badges, missions et challenges ;",
          "• ShopPoints, ShopCash, promotions et ShopBoost des Vendeurs, ventes apportées par un Créateur (ShopCreator) ;",
          "• billets achetés et scans à l’entrée ;",
          "• questions posées à l’assistant Kuetu Shop ;",
          "• échanges avec le service client, réclamations et litiges ;",
          "• signalements envoyés avec le bouton « Signaler » : contenu ou compte signalé, motif, précisions, date. Le contenu signalé (titre, extrait de message ou de commentaire) est conservé tel qu’il était au moment du signalement.",
          "# Paiements",
          "• références et statut des transactions, montants, dates, moyens de paiement utilisés, numéro Mobile Money de dépôt ou de retrait ;",
          "• soldes et opérations du Portefeuille (Recharges, Ventes, Livraisons).",
          "Les codes Mobile Money sont saisis chez le Prestataire de paiement (CinetPay) et Kuetu Shop ne les reçoit pas.",
          "# Comptes connectés",
          "• si vous connectez un compte externe : le nom du compte, les jetons d’accès (enregistrés chiffrés), les produits et médias importés, la date de la dernière synchronisation.",
          "# Données techniques et de diagnostic",
          "• type d’appareil, système d’exploitation, version de l’application, adresse IP, identifiant de notification push, journaux de connexion et de sécurité, rapports de plantage.",
          "# Localisation",
          "• si vous l’autorisez, votre position sert à proposer une adresse de livraison, montrer les boutiques proches ou suivre une livraison. Vous pouvez retirer cette autorisation dans les réglages de votre téléphone.",
          "• Livreurs : position pendant les courses, preuves de livraison (scan, photo autorisée, horodatage).",
          "# Caméra, micro et photos",
          "• utilisés seulement quand vous les activez : prendre une photo ou une vidéo, faire un live, scanner un QR, utiliser un filtre AR. Les filtres AR suivent le visage pendant leur utilisation pour placer l’effet."
        ]
      },
      {
        "title": "3. Finalités et bases légales",
        "body": [
          "| Créer et gérer les comptes, connecter un compte Google, Facebook ou TikTok | Exécution du contrat (CGU), consentement",
          "| Vérifier l’âge et l’identité des Vendeurs | Obligation légale, exécution du contrat",
          "| Afficher les produits, traiter les commandes, les ShopDeal et les offres « Je cherche » | Exécution du contrat",
          "| Organiser et suivre les livraisons | Exécution du contrat",
          "| Faciliter et vérifier les paiements, bloquer et libérer les fonds | Exécution du contrat, obligation légale",
          "| Calculer les commissions, ShopRewards, ShopCreator, badges et classements | Exécution du contrat",
          "| Diffuser les lives, stories, cadeaux et challenges | Exécution du contrat",
          "| Répondre à l’assistance, traiter les litiges et réclamations | Exécution du contrat, intérêt légitime",
          "| Analyser automatiquement les photos et vidéos pour bloquer les contenus interdits | Intérêt légitime, obligation légale",
          "| Traiter les signalements et modérer les contenus et comptes signalés | Intérêt légitime, obligation légale",
          "| Protéger les comptes, prévenir la fraude et le blanchiment | Intérêt légitime, obligation légale",
          "| Personnaliser le fil et la recherche à partir de votre activité | Consentement (retirable à tout moment)",
          "| Montrer aux Vendeurs des statistiques agrégées (demandes « Je cherche », pics d’achat) | Intérêt légitime",
          "| Assurer le fonctionnement, la maintenance et l’amélioration de l’application | Intérêt légitime",
          "| Envoyer des notifications et des offres commerciales | Consentement (retirable à tout moment)",
          "| Respecter les obligations légales, comptables et fiscales | Obligation légale",
          "Le Code du numérique de la RDC exige en principe le consentement préalable et explicite de la personne. Ce consentement est recueilli à l’inscription et peut être retiré à tout moment, dans les limites prévues par la loi. Le retrait n’affecte pas les traitements déjà effectués."
        ]
      },
      {
        "title": "4. Recommandations personnalisées",
        "body": [
          "• Elles ne sont activées que si vous l’acceptez, dans Profil > Paramètres > Confidentialité (ou Préférences de contenu). Sans votre accord, le fil n’est pas personnalisé à partir de votre activité.",
          "• Elles utilisent vos vues, j’aime, abonnements, recherches, ajouts au panier, achats, partages et besoins « Je cherche ». Les signaux anciens comptent de moins en moins (leur poids est divisé par deux tous les 10 jours).",
          "• Vous pouvez retirer votre accord à tout moment : la personnalisation s’arrête."
        ]
      },
      {
        "title": "5. Ce qui est public et ce qui reste privé",
        "body": [
          "• Public : nom et photo de profil, nom d’utilisateur, boutique, produits, prix, stories, vidéos, lives, commentaires, avis, badges, étoiles de confiance, nombre d’abonnés. Pour une promotion : nom de boutique, produit, ancien et nouveau prix, pourcentage de réduction, palier.",
          "• Visible seulement par l’autre partie d’une commande : nom, téléphone et lieu de remise.",
          "• Privé : date de naissance, e-mail, téléphone, adresse, documents de vérification, solde et opérations du Portefeuille, ShopPoints, ShopCash, motifs de clawback, messages.",
          "• Les classements des meilleures offres et les statistiques montrées aux Vendeurs n’affichent jamais l’identité des acheteurs."
        ]
      },
      {
        "title": "6. Partage des données",
        "body": [
          "Les données sont communiquées uniquement dans la mesure nécessaire à :",
          "• le Vendeur ou le Client concerné, pour préparer et exécuter la commande (nom, téléphone, lieu de remise) ;",
          "• les Livreurs employés par Kuetu Shop et les partenaires logistiques autorisés, pour effectuer la livraison, et seulement pour cela ;",
          "• l’Organisateur d’un événement, pour le contrôle des billets (nom et billet uniquement) ;",
          "• les prestataires listés ci-dessous, pour faire fonctionner le service ;",
          "• les autorités publiques ou judiciaires, lorsque la loi l’exige.",
          "| CinetPay | Rôle : Paiements Mobile Money | Données concernées : Montant, référence, numéro Mobile Money",
          "| Amazon Web Services (Amazon Rekognition) | Rôle : Analyse automatique des photos et vidéos | Données concernées : Images publiées",
          "| LiveKit | Rôle : Diffusion des lives | Données concernées : Vidéo, audio et messages du live",
          "| Sentry | Rôle : Rapports de plantage | Données concernées : Données techniques de l’erreur (sans nom, e-mail ni téléphone)",
          "| Expo | Rôle : Notifications push | Données concernées : Identifiant de notification, contenu de la notification",
          "| OpenStreetMap, CARTO, Nominatim | Rôle : Cartes et recherche d’adresse | Données concernées : Position ou adresse recherchée, adresse IP",
          "| Google, Meta, TikTok | Rôle : Connexion et Comptes connectés, à votre demande | Données concernées : Identifiant du compte, jetons d’accès",
          "Kuetu Shop encadre par contrat les prestataires qui traitent des données pour son compte et limite les informations communiquées au strict nécessaire. Kuetu Shop ne vend jamais vos données personnelles."
        ]
      },
      {
        "title": "7. Transferts internationaux",
        "body": [
          "Kuetu Shop exerce en RDC et à l’international. Certaines données sont hébergées ou traitées dans un autre pays que le vôtre, notamment chez l’hébergeur et chez les prestataires techniques ci-dessus, dont plusieurs sont établis aux États-Unis ou dans l’Union européenne. Ces transferts ont lieu seulement vers des pays ou des prestataires offrant un niveau de protection suffisant, ou avec les garanties exigées par la loi applicable."
        ]
      },
      {
        "title": "8. Durée de conservation",
        "body": [
          "Les données sont gardées le temps nécessaire à leur finalité, puis supprimées ou anonymisées. Certaines sont gardées plus longtemps lorsqu’une obligation légale, comptable ou réglementaire l’exige, ou pour la défense de droits en justice.",
          "| Données du compte | Durée du compte, puis suppression sous 30 jours après la fermeture",
          "| Pièces d’identité et documents de vérification | Durée du compte + 1 an",
          "| Commandes, paiements, factures | 10 ans (obligations comptables OHADA)",
          "| Messages et preuves liés à un litige | Jusqu’à la clôture du litige + 5 ans",
          "| Signalements et décisions de modération | 3 ans après la décision ; supprimés avec le compte de la personne qui a signalé",
          "| Stories | 72 heures, puis suppression automatique",
          "| Position des Livreurs pendant les courses | 30 jours, puis suppression automatique",
          "| Codes de vérification et liens de connexion | Quelques minutes (15 minutes au plus), puis inutilisables",
          "| Jetons des comptes connectés | Jusqu’à la déconnexion du compte externe",
          "| Données techniques et journaux de connexion | 12 mois",
          "| Signaux de recommandation | Jusqu’au retrait du consentement",
          "| Consentement aux offres commerciales | Jusqu’au retrait, ou 3 ans sans activité"
        ]
      },
      {
        "title": "9. Sécurité",
        "body": [
          "Kuetu Shop applique des mesures techniques et organisationnelles adaptées aux risques : chiffrement des échanges, mots de passe et jetons d’accès chiffrés, codes de vérification à usage unique et limités dans le temps, limitation des tentatives, accès par rôle et comptes nominatifs, journalisation des accès, sauvegardes, confidentialité imposée aux employés et aux Livreurs. Aucun système n’étant parfaitement sûr, Kuetu Shop ne peut garantir une sécurité absolue. En cas de violation de données présentant un risque, Kuetu Shop prévient l’autorité compétente et les personnes concernées dans les conditions prévues par la loi."
        ]
      },
      {
        "title": "10. Mineurs",
        "body": [
          "• Il faut avoir au moins 13 ans pour créer un compte, ou l’âge plus élevé que fixe la loi de votre pays (de 14 à 16 ans dans plusieurs pays d’Europe).",
          "• Un utilisateur mineur peut acheter avec l’accord de ses parents ou de son tuteur légal. Vendre est réservé aux personnes majeures selon la loi de leur pays, et jamais avant 18 ans.",
          "• La date de naissance n’est jamais affichée aux autres utilisateurs. Seule l’équipe Kuetu Shop la compare à la pièce d’identité d’un Vendeur.",
          "• Kuetu Shop ne collecte pas sciemment les données d’un enfant de moins de l’âge minimum. Si un tel compte est détecté, il est suspendu et ses données supprimées, sauf obligation légale."
        ]
      },
      {
        "title": "11. Vos droits",
        "body": [
          "Dans les conditions et limites prévues par la loi applicable, vous pouvez demander :",
          "• l’accès à vos données et une copie ;",
          "• la rectification de données inexactes (la plupart se corrigent dans Profil > Modifier le profil) ;",
          "• la suppression de vos données ;",
          "• la limitation de certains traitements ;",
          "• l’opposition à certains traitements, dont la prospection commerciale et les recommandations personnalisées ;",
          "• le retrait de votre consentement.",
          "Envoyez votre demande à ShipShop@klambocore.com. Kuetu Shop peut demander des informations raisonnables pour vérifier votre identité avant de répondre, et répond dans un délai de 30 jours. Vous pouvez aussi saisir l’autorité de protection des données compétente en RDC (ou celle de votre pays)."
        ]
      },
      {
        "title": "12. Suppression du compte et des données",
        "body": [
          "Vous pouvez demander la suppression de votre compte :",
          "• dans l’application ou sur le site : Profil > Paramètres > Compte > Supprimer mon compte (aussi accessible depuis Confidentialité) ;",
          "• sur le web, sans l’application : https://shipshop.klambocore.com/legal/suppression-donnees ;",
          "• par e-mail : ShipShop@klambocore.com, depuis l’e-mail du compte ou en indiquant le numéro de téléphone du compte.",
          "La suppression efface le profil, les connexions Google, Facebook et TikTok, les photos et les publications. Si vous vendez sur Kuetu Shop, votre boutique est fermée en même temps. Les commandes et écritures financières sont conservées sans lien avec votre profil, le temps imposé par les litiges et les obligations comptables (article 8). Les commandes et litiges en cours doivent être terminés avant la suppression ; le solde du Portefeuille est restitué au titulaire.",
          "Pour retirer seulement l’accès d’un réseau social, sans supprimer votre compte : Facebook > Paramètres > Apps et sites web ; Google > myaccount.google.com/permissions ; TikTok > Paramètres et confidentialité > Sécurité > Apps et services autorisés."
        ]
      },
      {
        "title": "13. Cookies, SDK et technologies similaires",
        "body": [
          "L’application et le site utilisent uniquement les technologies nécessaires au service et au diagnostic. Kuetu Shop n’intègre aucun SDK publicitaire ni outil de mesure d’audience tiers.",
          "| Session de connexion (stockage sécurisé du téléphone, cookie sur le site) | Finalité : Vous garder connecté | Choix : Indispensable",
          "| Préférences (langue, thème, son du fil) | Finalité : Mémoriser vos réglages | Choix : Indispensable",
          "| Sentry | Finalité : Diagnostiquer les plantages | Choix : Indispensable au bon fonctionnement",
          "| Expo Notifications | Finalité : Notifications push | Choix : Désactivables dans Profil > Notifications ou dans les réglages du téléphone",
          "| LiveKit | Finalité : Lives vidéo | Choix : Seulement quand vous regardez ou faites un live",
          "| Cartes OpenStreetMap / CARTO | Finalité : Afficher la carte et suivre une livraison | Choix : Seulement sur les écrans de carte"
        ]
      },
      {
        "title": "14. Modifications",
        "body": [
          "Cette politique peut être mise à jour pour refléter l’évolution de l’application, des traitements ou de la loi. La date de dernière mise à jour figure en haut du document. Les changements importants sont annoncés dans l’application."
        ]
      },
      {
        "title": "15. Contact",
        "body": [
          "Kuetu Shop SARL · ShipShop@klambocore.com · contact@klambocore.com · Siège : Kinshasa, RDC"
        ]
      }
    ]
  },
  "vendeur": {
    "slug": "vendeur",
    "title": "Politique vendeur",
    "label": "Politique vendeur",
    "intro": "Cette politique s’applique à toute personne qui vend sur Kuetu Shop. Elle fait partie des Conditions générales d’utilisation (CGU), avec la Politique d’utilisation. Elle explique comment ouvrir sa boutique, être payé, et utiliser les outils vendeur : outil Réduction et ShopRewards, ShopDeal, ShopBoost, ShopPro, ShopCreator et Comptes connectés.",
    "version": "1.3",
    "updatedAt": "2027-01-02",
    "sections": [
      {
        "title": "Ouvrir et faire vérifier sa boutique",
        "body": [
          "• Il faut être majeur selon la loi de son pays, et jamais avoir moins de 18 ans, pour ouvrir une boutique (Profil > Ouvrir ma boutique). Un même compte peut gérer plusieurs boutiques.",
          "• Renseignez le nom, la photo, les contacts et les horaires de la boutique. Les horaires s’affichent aux clients.",
          "• Faites vérifier votre identité (Profil > Paramètres > Compte > Vérification d’identité). Une boutique non vérifiée peut vendre, mais elle s’affiche « non vérifiée » et sans étoiles. Une boutique vérifiée reçoit le badge Boutique vérifiée et 3 étoiles.",
          "• Kuetu Shop compare votre date de naissance à votre pièce d’identité. Des documents d’entreprise (RCCM, patente) peuvent être demandés."
        ]
      },
      {
        "title": "Publier des produits",
        "body": [
          "• Publiez depuis l’onglet Publier : photos ou vidéo réelles, titre, description, prix, devise, stock, options (taille, couleur…), état et défauts connus.",
          "• Kuetu Shop peut proposer automatiquement une catégorie ou une description à partir de vos photos. Vérifiez-les : vous restez responsable de l’annonce.",
          "• Les photos et vidéos sont analysées automatiquement ; un contenu interdit est bloqué (Politique d’utilisation).",
          "• Tenez le stock et les prix à jour. Un produit sans stock ne doit pas rester en vente."
        ]
      },
      {
        "title": "Commandes, délais et remise",
        "body": [
          "• Le Client paie avant l’envoi. Vous voyez que la commande est payée, mais l’argent reste bloqué jusqu’à la remise.",
          "• Répondez et préparez la commande dans les délais affichés (objectif : 10 minutes pour répondre à une réservation).",
          "• À la remise, en boutique, au rendez-vous ou par un Livreur, le Client vérifie le produit puis son QR de remise est scanné. Le scan confirme la réception et débloque votre paiement.",
          "• Ne scannez jamais un QR avant que le Client ait le produit en main, et ne demandez jamais un paiement hors application."
        ]
      },
      {
        "title": "Paiement, commission et retraits",
        "body": [
          "• À la confirmation de remise, le montant de la vente, moins la commission Kuetu Shop et la commission Créateur éventuelle, est crédité au compartiment Ventes de votre Portefeuille.",
          "• Commission : 5 % de base, puis 4,5 %, 4 % ou 3,5 % selon les ventes du mois de la boutique (barème à l’article 9 des CGU). Les paliers Platinum et Legend et les promotions Standard la réduisent encore.",
          "• Retirer vos gains de ventes vers Mobile Money est gratuit. Montant minimum : 5 $US ou 5 000 CDF.",
          "• Une commande annulée ou remboursée après versement est reprise sur votre Portefeuille, avec le ShopCash et les ShopPoints liés.",
          "• Après la remise, seul le support Kuetu Shop peut accorder un remboursement, à la suite d’un souci signalé par le Client. Vous rendez exactement ce que vous avez reçu pour cette vente. Si votre Portefeuille ne couvre pas cette somme, vous avez 7 jours pour la réunir ; d’ici là, retraits, transferts et nouvelles précommandes sont bloqués, puis vos boutiques sont suspendues jusqu’au remboursement."
        ]
      },
      {
        "title": "Niveau de confiance et visibilité",
        "body": [
          "• Aucune étoile : boutique non vérifiée.",
          "• 3 étoiles : identité vérifiée.",
          "• 5 étoiles : boutique vérifiée avec au moins 20 ventes et des réductions sur au moins 30 % de ses produits.",
          "• La visibilité dépend aussi des avis, des commandes honorées, des promotions et des sanctions éventuelles."
        ]
      },
      {
        "title": "ShopRewards – Créer une promotion",
        "body": [
          "• La réduction se crée dans l’application (Profil > Paramètres > Ma boutique > Mes produits, bouton « Promo & boost », ou sur la fiche de votre produit, bloc « Promo et visibilité ») ou sur le site Kuetu Shop (page du produit), onglet « Réduction ». Choisissez le pourcentage (1 à 90 %), puis une durée (de 24 heures à 30 jours) ou « Sans fin », et activez. Vous pouvez arrêter la promotion à tout moment.",
          "• Une seule promotion active par produit. Durée minimale : 1 heure.",
          "• Le prix barré est le prix de référence calculé par Kuetu Shop : le prix pratiqué 14 jours avant, ou le dernier prix de vente des 14 derniers jours s’il est plus bas. Remonter un prix juste avant une promotion ne sert donc à rien.",
          "• Le prix vert, seul facturé, est le prix de référence moins la réduction."
        ]
      },
      {
        "title": "ShopRewards – Barème",
        "body": [
          "| Sans palier | Réduction : Moins de 5 % | Récompenses à l’activation : Le prix baisse, sans ShopPoints ni ShopCash",
          "| Light | Réduction : 5 à 9 % | Récompenses à l’activation : 50 ShopPoints",
          "| Standard | Réduction : 10 à 14 % | Récompenses à l’activation : 120 ShopPoints, 48 h de mise en avant, commission réduite de 1 point sur les 10 ventes suivantes",
          "| Forte | Réduction : 15 à 19 % | Récompenses à l’activation : 250 ShopPoints, 72 h de mise en avant",
          "| Flash | Réduction : 20 % et plus | Récompenses à l’activation : 500 ShopPoints, 72 h de mise en avant ; 3 promotions Flash par semaine au maximum",
          "• Une réduction de plus de 70 % est vérifiée par Kuetu Shop avant toute récompense.",
          "• Le ShopCash s’ajoute à chaque vente en promotion, à la confirmation de remise."
        ]
      },
      {
        "title": "ShopRewards – ShopCash et ShopPoints",
        "body": [
          "• ShopCash : 10 % du montant de la réduction, crédité au compartiment Ventes quand le Client confirme la réception. Exemple : produit à 100 $, réduction de 20 % ; le Client paie 80 $ ; vous recevez 2 $ de ShopCash.",
          "• ShopPoints : ils s’accumulent et font monter votre boutique de palier. Ils n’ont pas de valeur en argent.",
          "| Bronze | ShopPoints : De 0 à 999 | Avantages : Palier de départ",
          "| Silver | ShopPoints : À partir de 1 000 | Avantages : Badge Silver",
          "| Gold | ShopPoints : À partir de 5 000 | Avantages : Badge Gold",
          "| Platinum | ShopPoints : À partir de 20 000 | Avantages : Badge Platinum, commission réduite de 0,5 point",
          "| Legend | ShopPoints : À partir de 50 000 | Avantages : Badge Legend, commission réduite de 0,5 point",
          "• Vos ShopPoints, votre palier et votre ShopCash du mois s’affichent dans vos outils vendeur (carte ShopRewards).",
          "• Les meilleures offres de la semaine apparaissent dans un classement public, sans l’identité des acheteurs."
        ]
      },
      {
        "title": "ShopRewards – Interdits et clawback",
        "body": [
          "• Interdit : gonfler un prix pour afficher une fausse réduction, acheter ses propres produits ou les faire acheter par un proche ou un second compte, créer des commandes fictives, promettre un autre prix que le prix vert.",
          "• Clawback : si une commande est annulée, remboursée ou frauduleuse, Kuetu Shop reprend le ShopCash et les ShopPoints liés à cette vente.",
          "• En cas d’abus, Kuetu Shop peut suspendre la promotion, retirer les badges ou suspendre le compte (Politique d’utilisation).",
          "• Le cashback pour les Clients n’est pas encore proposé."
        ]
      },
      {
        "title": "ShopDeal – Négocier un prix",
        "body": [
          "• Dans une conversation avec un Client, créez un ShopDeal : produit, prix unitaire négocié, quantité, frais de livraison éventuels, note et date d’expiration (facultative).",
          "• Le prix négocié ne peut pas dépasser le prix public. Le Client accepte, refuse ou fait une contre-proposition ; vous pouvez répondre ou annuler tant que l’offre n’est pas payée.",
          "• Le Client paie par le lien sécurisé Kuetu Shop ; un ShopDeal sur un produit en stock devient aussitôt une commande normale (solde bloqué, QR de remise, commission).",
          "# Précommande ShopDeal (boutiques vérifiées uniquement)",
          "• La précommande permet de vendre un produit pas encore en stock : le Client paie le produit à l’avance, vous l’approvisionnez, puis il le retire en boutique ou se le fait livrer.",
          "• Elle est réservée aux boutiques vérifiées : votre identité vendeur (KYC) doit être approuvée, et l’équipe Kuetu Shop doit avoir activé la précommande pour votre boutique. Si la vérification est retirée, aucune nouvelle précommande ne peut être envoyée ni payée ; celles déjà payées vont jusqu’à la remise.",
          "• Dans le ShopDeal, choisissez « Précommande » : variante exacte (couleur, taille), quantité, prix négocié et date de disponibilité estimée. Aucun frais de livraison à l’avance : ils sont calculés quand le colis est prêt et payés à part.",
          "• La date est une estimation, jamais une garantie. En cas de retard, indiquez la nouvelle date et le motif : le Client est prévenu.",
          "• Dès que le Client paie, le prix net (commission déduite) est versé sur votre portefeuille vendeur pour préparer la commande : achat ou fabrication du produit. Le prix du produit ne vous est pas versé une seconde fois à la remise.",
          "• Suivez tout dans l’espace vendeur, rubrique Précommandes : lots d’approvisionnement, réceptions (quantités reçues, acceptées, endommagées), attribution des unités à chaque Client, colis prêts.",
          "• Une unité reçue ne rend aucune précommande prête tant qu’elle n’est pas contrôlée et attribuée à ce Client (même produit, même variante). Ne déclarez un colis prêt que s’il est physiquement en boutique.",
          "• Le Client choisit alors le retrait en boutique (QR de remise) ou la livraison. Pour une livraison, vous indiquez les frais ; le Client les accepte et les paie à part.",
          "• Produit introuvable : déclarez-le indisponible, le Client est remboursé intégralement. Une demande d’annulation faite avant la remise est acceptée (remboursement) ou refusée avec un motif.",
          "• Tout remboursement reprend sur votre portefeuille la somme déjà reçue pour cette précommande. Gardez-la disponible. Si votre portefeuille ne la couvre pas, l’annulation est enregistrée, mais le Client attend son remboursement : vous avez 7 jours pour recharger votre portefeuille. D’ici là, vos retraits, vos transferts et vos nouvelles précommandes sont bloqués. Dès que votre portefeuille couvre la somme, le Client est remboursé automatiquement. Passé ce délai, vos boutiques sont suspendues ; elles sont réactivées dès que le Client est remboursé."
        ]
      },
      {
        "title": "ShopBoost – Mettre un produit en avant",
        "body": [
          "• ShopBoost affiche votre produit dans le fil « Pour toi » d’une zone que vous choisissez (ville, commune, quartier ou avenue), environ une carte sur six, avec la mention « Sponsorisé ».",
          "• Il s’achète dans l’application (Profil > Paramètres > Ma boutique > Mes produits, bouton « Promo & boost », ou sur la fiche de votre produit, bloc « Promo et visibilité ») ou sur le site Kuetu Shop (page du produit), onglet « ShopBoost », et se paie avec votre Portefeuille. Le prix est converti dans la devise de la boutique. Sans zone choisie, le boost couvre toutes les zones.",
          "| 1 jour | 3 $US",
          "| 3 jours | 9 $US",
          "| 7 jours (le plus choisi) | 25 $US",
          "| 1 mois | 90 $US",
          "| 6 mois | 450 $US",
          "| 1 an | 800 $US",
          "• Racheter un pack pour la même zone prolonge la mise en avant au lieu d’en créer une seconde.",
          "• Vous voyez les vues et les clics du produit sponsorisé.",
          "• Les promotions Standard, Forte et Flash donnent aussi des heures de mise en avant gratuites."
        ]
      },
      {
        "title": "ShopPro – Outils étendus",
        "body": [
          "• ShopPro est un abonnement optionnel : 10 $US pour 30 jours, payé avec votre Portefeuille (Outils vendeur > Mes boutiques). Le renouveler ajoute 30 jours.",
          "• Il donne des outils de productivité étendus (rapports et analyses). Il n’est nécessaire ni pour vendre, ni pour être visible."
        ]
      },
      {
        "title": "ShopCreator – Vendre avec des créateurs",
        "body": [
          "• Fixez une commission Créateur (de 0 à 50 % du prix) dans l’application (Profil > Paramètres > Ma boutique > Mes produits, bouton « Promo & boost », ou sur la fiche de votre produit, bloc « Promo et visibilité ») ou sur le site Kuetu Shop (page du produit), onglet « ShopCreator ». À 0 %, le produit n’est pas proposé aux créateurs.",
          "• Un Créateur ajoute le produit à ShopCreator et partage le lien de la fiche. Si la vente vient de ce lien, sa commission est retenue sur votre versement, à la confirmation de remise.",
          "• Un Créateur peut aussi demander à présenter vos produits en live. En l’acceptant (Mes boutiques > « Promoteurs en live »), vous fixez sa part, de 1 à 50 % du prix. Elle vaut pour tous vos produits ouverts aux créateurs, en live et par lien, à la place de la commission du produit. Un produit à 0 % reste sans commission.",
          "• Sur vos produits en promotion, fixez un taux à part, en général plus bas, pour protéger votre marge. Il est le même pour tous les créateurs, avec ou sans accord. À 0 %, vos promotions ne donnent pas de commission. Tant que vous ne l’avez pas fixé, la part habituelle s’applique.",
          "• Vous pouvez modifier une part ou retirer un accord à tout moment ; le Créateur est prévenu. Les commandes déjà payées gardent leur taux. Après un retrait, ses liens reprennent la commission du produit.",
          "• Aucune commission n’est due sur une commande annulée ou remboursée."
        ]
      },
      {
        "title": "Stories et lives",
        "body": [
          "• Une story présente un produit, une arrivée ou une promotion. Elle reste visible 72 heures, puis elle est supprimée.",
          "• En live, présentez vos produits en direct : les clients achètent sans quitter le live et peuvent vous envoyer des cadeaux."
        ]
      },
      {
        "title": "Comptes connectés – Importer son catalogue",
        "body": [
          "• Profil > Paramètres > Sécurité et autorisations > Comptes connectés : connectez vos comptes Google, TikTok, TikTok Shop, Facebook, Facebook Business, Instagram Business ou Google Merchant.",
          "• Importez vos produits et vos médias dans votre boutique ; vous pouvez déconnecter un compte à tout moment.",
          "• Certains connecteurs attendent la validation de la plateforme concernée et peuvent être indisponibles."
        ]
      },
      {
        "title": "Sanctions",
        "body": [
          "Les manquements à cette politique sont traités selon le barème de la Politique d’utilisation (avertissement, baisse de visibilité, suspension de promotion ou de ShopBoost, clawback, suspension ou fermeture du compte)."
        ]
      }
    ]
  },
  "mentions-legales": {
    "slug": "mentions-legales",
    "title": "Mentions légales",
    "label": "Mentions légales",
    "intro": "L’application mobile Kuetu Shop (Android et iOS) et le site https://shipshop.klambocore.com sont édités par la société ci-dessous. Ces informations sont accessibles dans l’application (Profil > Aide et informations > Conditions et politiques > Mentions légales) et sur le site (https://shipshop.klambocore.com/legal/mentions-legales).",
    "version": "1.2",
    "updatedAt": "2026-12-29",
    "sections": [
      {
        "title": "Éditeur",
        "body": [
          "| Nom commercial | Kuetu Shop",
          "| Dénomination sociale | Kuetu Shop SARL",
          "| Forme juridique | Société à responsabilité limitée (SARL), régie par l’Acte uniforme OHADA relatif au droit des sociétés commerciales et du GIE",
          "| Siège social | Kinshasa, République démocratique du Congo",
          "| Associés fondateurs | Nathan Ifasane Ngambili Lokombe (fondateur) et Kilem Ndoy Yannick (CTO), à parts égales",
          "| Directeur de la publication | Nathan Ifasane Ngambili Lokombe, en qualité de gérant",
          "| E-mail principal | ShipShop@klambocore.com",
          "| E-mail secondaire | contact@klambocore.com",
          "| Site web | https://shipshop.klambocore.com",
          "| Zone d’activité | République démocratique du Congo et international (pays de livraison listés dans l’application)"
        ]
      },
      {
        "title": "Hébergement et prestataires techniques",
        "body": [
          "Kuetu Shop s’appuie sur les prestataires suivants. Chacun ne reçoit que les données nécessaires à son rôle (voir la Politique de confidentialité).",
          "| Paiements Mobile Money (M-Pesa, Orange Money, Airtel Money), dépôts et retraits | CinetPay",
          "| Analyse automatique des photos et vidéos (modération, aide à la description des produits) | Amazon Web Services (Amazon Rekognition)",
          "| Diffusion des lives vidéo | LiveKit",
          "| Rapports de plantage et diagnostic des erreurs | Sentry",
          "| Notifications push | Expo (Expo Application Services)",
          "| Contenus éditoriaux publiés par Kuetu Shop | Sanity",
          "| Cartes, recherche d’adresse et suivi de livraison | OpenStreetMap, CARTO et Nominatim",
          "| Connexion avec un compte tiers et import de catalogue (Comptes connectés) | Google, Meta (Facebook, Instagram) et TikTok",
          "Cartes : © les contributeurs d’OpenStreetMap (licence ODbL) et © CARTO."
        ]
      },
      {
        "title": "Distribution de l’application",
        "body": [
          "• Version web : https://shipshop.klambocore.com"
        ]
      },
      {
        "title": "Adresses publiques des documents",
        "body": [
          "• Conditions générales d’utilisation : https://shipshop.klambocore.com/legal/cgu",
          "• Politique d’utilisation : https://shipshop.klambocore.com/legal/utilisation",
          "• Politique de confidentialité : https://shipshop.klambocore.com/legal/confidentialite",
          "• Politique vendeur : https://shipshop.klambocore.com/legal/vendeur",
          "• Lexique Kuetu Shop : https://shipshop.klambocore.com/legal/lexique",
          "• Guide d’utilisation : https://shipshop.klambocore.com/legal/aide",
          "• Suppression du compte et des données : https://shipshop.klambocore.com/legal/suppression-donnees"
        ]
      },
      {
        "title": "Propriété intellectuelle",
        "body": [
          "La marque Kuetu Shop, son logo (maison orange avec un sac de courses blanc, sur un sourire vert), la mascotte, le slogan « La créativité devient une opportunité », l’interface, les textes, les éléments graphiques et le code de l’application appartiennent à Kuetu Shop SARL.",
          "Les noms ShopDeal, ShopRewards, ShopCash, ShopPoints, ShopBoost, ShopPro, ShopCreator, ShopNeeds, ShopWallet, ShopFeed et ShopStore désignent des services de Kuetu Shop SARL. Leur sens est expliqué dans le Lexique Kuetu Shop.",
          "Toute reproduction ou utilisation sans autorisation écrite est interdite."
        ]
      },
      {
        "title": "Données personnelles",
        "body": [
          "Le responsable du traitement est Kuetu Shop SARL. Contact : ShipShop@klambocore.com. Le détail figure dans la Politique de confidentialité."
        ]
      },
      {
        "title": "Signalement d’un contenu illicite",
        "body": [
          "Tout contenu, produit, live ou compte illicite peut être signalé avec le bouton « Signaler » (icône drapeau) présent dans l’application et sur le site : fiche produit, page boutique, story, live, commentaire, conversation et demande « Je cherche ». Il peut aussi être signalé par e-mail à ShipShop@klambocore.com, en indiquant le lien ou le nom du contenu. Voir la Politique d’utilisation."
        ]
      },
      {
        "title": "Droit applicable",
        "body": [
          "Droit de la République démocratique du Congo et Actes uniformes OHADA, sous réserve des dispositions impératives des autres pays où le service est proposé."
        ]
      }
    ]
  }
};
