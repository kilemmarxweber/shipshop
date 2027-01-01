import type { AssistLink } from "@/lib/ai/catalog-chat";
import {
  getPlatformFeeSettings,
  minCashMoveLabel,
} from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";
import { managedShopsWhere } from "@/lib/shop-access";

/**
 * Base de connaissances de l'assistant : ce que l'app Kuetu Shop fait vraiment.
 * Chaque sujet = mots-clés (sans accents) + réponse courte + liens + relances.
 * Règle : ne jamais promettre une fonction qui n'existe pas (ex. pas de
 * paiement à la livraison : le client paie d'abord, le vendeur est crédité
 * à la confirmation de réception).
 */
export type KnowledgeTopic = {
  id: string;
  /** Expressions (texte normalisé, sans accents). */
  keys: RegExp[];
  answer: (fees: FeeFacts) => string;
  links: AssistLink[];
  followUps: string[];
};

export type FeeFacts = {
  depositPct: number;
  withdrawPct: number;
  externalPct: number;
  internalPct: number;
  /** Commission sur les ventes : vendeurs seulement, `null` pour un client. */
  salePct: number | null;
};

const route = (id: string, title: string, href: string, subtitle?: string) =>
  ({ id, kind: "route", title, href, subtitle }) satisfies AssistLink;

export function normalizeText(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const TOPICS: KnowledgeTopic[] = [
  {
    id: "about",
    keys: [
      /(c est quoi|qu est ce que|que veut dire) (k[uw]etu|ship ?shop)|(k[uw]etu ?shop|ship ?shop) c est|que fait (l app|k[uw]etu|ship ?shop)|a quoi sert|comment (ca|ça) marche|comment fonctionne|presente|explique(-| )moi (k[uw]etu|ship ?shop)|tu sers a quoi|qui es[- ]tu/,
    ],
    answer: () =>
      "Kuetu Shop est un réseau social de commerce : tu découvres des produits en vidéo, tu achètes en quelques touches et tu suis la livraison jusqu’à chez toi.\n\n" +
      "• Acheteurs : Pour toi, Découvrir, Je cherche (publie ton besoin, les vendeurs te répondent).\n" +
      "• Vendeurs : Business, catalogue, commandes, lives.\n" +
      "• Créateurs & artistes : vidéos, lives, billets de concerts.\n" +
      "Le paiement se fait dans l’app (Mobile Money ou solde Kuetu Shop).",
    links: [
      route("discover", "Découvrir", "/(tabs)/boutique", "Business et produits"),
      route("wanted", "Je cherche", "/(tabs)/publish?mode=wanted", "Publier un besoin"),
    ],
    followUps: [
      "Comment acheter un produit ?",
      "Comment ouvrir mon Business ?",
      "Comment fonctionne Je cherche ?",
    ],
  },
  {
    id: "buy",
    keys: [
      /comment (acheter|commander|passer (une )?commande)|acheter (un|ce) produit|faire un achat|ajouter au panier|panier/,
    ],
    answer: () =>
      "Pour acheter :\n" +
      "1. Ouvre le produit (depuis Pour toi, Découvrir ou un Business).\n" +
      "2. Touche Acheter ou ajoute-le au panier.\n" +
      "3. Choisis livraison ou retrait au Business, puis indique ton adresse et ton téléphone.\n" +
      "4. Paie par Mobile Money ou avec ton solde Kuetu Shop.\n" +
      "Tu suis ensuite la commande en temps réel dans Commandes.",
    links: [
      route("cart", "Mon panier", "/cart"),
      route("orders", "Mes commandes", "/orders"),
    ],
    followUps: [
      "Quels moyens de paiement ?",
      "Comment se passe la livraison ?",
      "Puis-je négocier le prix ?",
    ],
  },
  {
    id: "pay",
    keys: [
      /paiement|payer|moyen(s)? de paiement|mobile money|m-?pesa|orange money|airtel|carte bancaire|cash|espece|a la livraison/,
    ],
    answer: () =>
      "Le paiement se fait dans l’app, avant l’envoi :\n" +
      "• Mobile Money (M-Pesa, Orange Money, Airtel Money) via CinetPay ;\n" +
      "• ou ton solde Kuetu Shop (Portefeuille).\n" +
      "Ton argent est protégé : le vendeur n’est payé qu’après ta confirmation de réception. " +
      "Le paiement en espèces à la livraison n’est pas proposé.",
    links: [route("wallet", "Mon portefeuille", "/wallet")],
    followUps: [
      "Comment recharger mon solde ?",
      "Comment se passe la livraison ?",
      "Et si j’ai un problème avec ma commande ?",
    ],
  },
  {
    id: "delivery",
    keys: [
      /livraison|livrer|livreur|delai|suivi|suivre (ma|la) commande|colis|qr|retrait (en|au) (boutique|business)|recuperer/,
    ],
    answer: () =>
      "Livraison :\n" +
      "• Choisis livraison à domicile ou retrait au Business au moment de payer ; les frais de livraison s’affichent avant le paiement.\n" +
      "• Tu suis le livreur sur la carte dans Commandes.\n" +
      "• À la remise, un QR code confirme la réception : c’est ce qui débloque le paiement du vendeur.",
    links: [route("orders", "Suivre mes commandes", "/orders")],
    followUps: [
      "Et si j’ai un problème avec ma commande ?",
      "Comment devenir livreur ?",
    ],
  },
  {
    id: "wallet",
    keys: [
      /portefeuille|wallet|solde|recharg|deposer|depot|retirer|retrait|minimum|frais/,
    ],
    answer: (fees) =>
      "Portefeuille Kuetu Shop :\n" +
      `• Déposer : par Mobile Money (frais ${fees.depositPct} %). L’argent arrive dans tes Recharges, prêt pour tes achats.\n` +
      `• Retirer : vers ton numéro Mobile Money — Ventes sans frais, Recharges et Livraisons ${fees.withdrawPct} %.\n` +
      `• Envoyer à un autre compte Kuetu Shop : ${fees.internalPct > 0 ? `${fees.internalPct} %` : "gratuit"}.\n` +
      `• Minimum : ${minCashMoveLabel("USD").replace("Minimum ", "")}, ${minCashMoveLabel("CDF").replace("Minimum ", "")} ou ${minCashMoveLabel("KW").replace("Minimum ", "")}.`,
    links: [route("wallet", "Ouvrir le portefeuille", "/wallet")],
    followUps: [
      "Quels moyens de paiement ?",
      "Comment vendre sur Kuetu Shop ?",
    ],
  },
  {
    id: "sell",
    keys: [
      /vendre|ouvrir (ma|une|mon|un) (boutique|business)|creer (ma|une|mon|un) (boutique|business)|devenir vendeu|publier (un )?produit|mettre en vente|commission/,
    ],
    answer: (fees) =>
      "Vendre sur Kuetu Shop :\n" +
      "1. Crée ton Business depuis Publier.\n" +
      "2. Ajoute tes produits (photos, vidéo, prix, stock).\n" +
      "3. Vérifie ton identité (KYC) pour obtenir le badge Business vérifié : plus de confiance, plus de ventes.\n" +
      `Le client paie d’abord ; tu es crédité à la confirmation de réception${
        fees.salePct == null
          ? ", moins la commission Kuetu Shop affichée dans ton espace vendeur"
          : ` (commission ${fees.salePct} % par vente)`
      }. Tes gains arrivent dans Ventes et se retirent sans frais.`,
    links: [
      route("publish", "Publier un produit", "/(tabs)/publish?mode=sell"),
      route("kyc", "Vérifier mon identité", "/kyc"),
    ],
    followUps: [
      "C’est quoi un Business vérifié ?",
      "Comment faire un live ?",
      "Comment retirer mes gains ?",
    ],
  },
  {
    id: "verified",
    keys: [
      /verifie|badge|kyc|confiance|fiable|serieux|arnaque|escroc|securite|vrai vendeur/,
    ],
    answer: () =>
      "Un Business vérifié a un vendeur dont l’identité a été contrôlée par Kuetu Shop (KYC). Son badge et ses étoiles apparaissent sur sa page.\n\n" +
      "Pour acheter sans risque : paie toujours dans l’app (jamais en dehors), et ne confirme la réception qu’une fois le colis en main.",
    links: [route("kyc", "Faire vérifier mon Business", "/kyc")],
    followUps: [
      "Ce Business est-il vérifié ?",
      "Quels moyens de paiement ?",
    ],
  },
  {
    id: "wanted",
    keys: [/je cherche|besoin|demande|wanted|(?:ship|shop) ?needs\b|introuvable|je ne trouve pas/],
    answer: () =>
      "Je cherche : tu publies ce que tu veux (photo, budget, quartier) et les vendeurs te font des offres. Tu compares, tu discutes, puis tu acceptes la meilleure — le paiement reste protégé dans l’app.",
    links: [route("wanted", "Publier un besoin", "/(tabs)/publish?mode=wanted")],
    followUps: [
      "Comment acheter un produit ?",
      "Puis-je négocier le prix ?",
    ],
  },
  {
    id: "deal",
    keys: [/negoci|reduction|baisser (le )?prix|promo|(?:ship|shop) ?deal\b|remise|moins cher/],
    answer: () =>
      "Oui ! Écris au vendeur depuis la page du produit : il peut t’envoyer un ShopDeal, une offre à prix spécial que tu acceptes en un geste. Les promos en cours sont aussi signalées sur les produits.",
    links: [route("inbox", "Mes messages", "/(tabs)/messages")],
    followUps: ["Comment contacter un vendeur ?", "Comment acheter un produit ?"],
  },
  {
    id: "preorder",
    keys: [
      /pre ?-?commande|precommander|achat anticipe|payer (a|en) l avance|paye d avance|pas encore en stock|reapprovisionn/,
    ],
    answer: () =>
      "La précommande ShopDeal sert quand le produit n’est pas encore en stock. Seul un Business vérifié (identité du vendeur contrôlée) peut te l’envoyer, dans les messages.\n" +
      "• Tu paies le produit maintenant : la somme est versée au Business vérifié pour préparer ta commande.\n" +
      "• La date de disponibilité est une estimation, pas une garantie : en cas de retard, tu reçois la nouvelle date.\n" +
      "• Quand ton colis est prêt, tu es prévenu et tu choisis : retrait au Business, ou livraison avec des frais calculés à ce moment et payés à part.\n" +
      "• Produit indisponible ou annulation acceptée : tu es remboursé en entier sur ton portefeuille. Si le Business doit d’abord rendre la somme reçue, le remboursement attend, puis se fait automatiquement ; sans retour sous 7 jours, le Business est suspendu.\n" +
      "Vendeur : la précommande est réservée aux Business vérifiés et activés par l’équipe Kuetu Shop. Le prix net (commission déduite) arrive sur ton portefeuille dès le paiement ; il est repris si la précommande est annulée. S’il n’y est plus, tu as 7 jours pour recharger ton portefeuille (retraits, transferts et nouvelles précommandes bloqués d’ici là), sinon tes Business sont suspendus jusqu’au remboursement du client.",
    links: [route("inbox", "Mes messages", "/(tabs)/messages")],
    followUps: ["Ce Business est-il vérifié ?", "Puis-je négocier le prix ?"],
  },
  {
    id: "glossary",
    keys: [
      /lexique|glossaire|que (veut dire|signifie)|(?:ship|shop) ?rewards\b|(?:ship|shop) ?cash\b|(?:ship|shop) ?points\b|(?:ship|shop) ?boost\b|(?:ship|shop) ?pro\b|(?:ship|shop) ?creator\b|(?:ship|shop) ?connect\b|comptes? connectes?|(?:ship|shop) ?wallet\b|(?:ship|shop) ?needs\b|sponsorise/,
    ],
    answer: (fees) =>
      "Les mots de Kuetu Shop :\n" +
      "• ShopDeal : une offre à prix négocié que le vendeur t’envoie dans les messages.\n" +
      "• ShopRewards : les récompenses des vendeurs qui baissent un prix avec l’outil Réduction (ShopPoints, ShopCash, mise en avant).\n" +
      "• ShopCash : 10 % de la réduction, versé au vendeur quand le client confirme la réception.\n" +
      "• ShopBoost : la mise en avant payante d’un produit dans le fil d’une zone (mention « Sponsorisé »).\n" +
      "• ShopPro : l’abonnement vendeur optionnel, 10 $US pour 30 jours.\n" +
      "• ShopCreator : la commission d’un créateur qui fait vendre un produit.\n" +
      "• Comptes connectés : la connexion de tes comptes Google, TikTok, Facebook ou Instagram.\n" +
      (fees.salePct == null ? "" : `• Commission : ${fees.salePct} % par vente au plus, retenue à la réception.\n`) +
      "Tout est expliqué dans le Lexique.",
    links: [
      route("lexique", "Lexique Kuetu Shop", "/legal/lexique"),
      route("shiprewards", "Programme ShopRewards", "/legal/shiprewards"),
    ],
    followUps: ["Comment vendre sur Kuetu Shop ?", "Puis-je négocier le prix ?"],
  },
  {
    id: "report",
    keys: [
      /signaler (un|une|ce|cette|le|la|l) ?(contenu|produit|article|boutique|business|compte|story|live|commentaire|message|vendeur|utilisateur|annonce|conversation)|signalement|harcel|arnaqu|faux compte|contenu (choquant|inappropri|sexuel|violent)/,
    ],
    answer: () =>
      "Pour signaler un contenu ou un compte, touche l’icône drapeau « Signaler » : sur la fiche du produit, la page du Business, une story, un live, une conversation ou une demande « Je cherche » (sous un commentaire, touche « Signaler »).\n" +
      "Choisis le motif, ajoute des précisions si tu veux, et envoie. C’est confidentiel : la personne ne sait pas qui l’a signalée.\n" +
      "En cas de danger immédiat, contacte aussi les autorités. Pour une commande non conforme, ne confirme pas la réception et écris au support.",
    links: [route("usage", "Politique d’utilisation", "/legal/utilisation")],
    followUps: ["Que faire si mon colis n’arrive pas ?", "Ce Business est-il vérifié ?"],
  },
  {
    id: "contact",
    keys: [/contacter|ecrire (au|a un) vendeur|message|discuter|parler (au|a un) vendeur|whatsapp|numero du vendeur/],
    answer: () =>
      "Pour parler à un vendeur, ouvre son produit ou son Business et touche Message. La conversation reste dans Kuetu Shop (plus sûr), et le vendeur peut t’y envoyer un ShopDeal.",
    links: [route("inbox", "Mes messages", "/(tabs)/messages")],
    followUps: ["Puis-je négocier le prix ?", "Ce Business est-il vérifié ?"],
  },
  {
    id: "problem",
    keys: [/rembours|annul|probleme|pas recu|jamais recu|litige|abime|defectueux|retourner|reclamation|support|service client|besoin d aide/],
    answer: () =>
      "Désolé pour le souci. Je ne peux pas annuler ni rembourser moi-même, mais voici quoi faire :\n" +
      "1. Ne confirme pas la réception si le colis n’est pas conforme : le vendeur n’est pas encore payé.\n" +
      "2. Écris au vendeur depuis la commande.\n" +
      "3. Souci découvert après la remise : ouvre ta commande et touche « Signaler un souci » dans les 48 heures. L’équipe Kuetu Shop peut t’accorder un remboursement : l’article en entier, et la livraison seulement si le livreur n’a jamais récupéré l’article.\n" +
      "4. Sans solution, contacte le support depuis Aide.",
    links: [
      route("orders", "Mes commandes", "/orders"),
      route("aide", "Aide / support", "/legal/aide"),
    ],
    followUps: ["Comment se passe la livraison ?", "Comment contacter un vendeur ?"],
  },
  {
    id: "live",
    keys: [/live|direct|stream/],
    answer: () =>
      "Les lives Kuetu Shop : les vendeurs et créateurs présentent leurs produits en direct, tu poses tes questions et tu achètes sans quitter le live.",
    links: [route("lives", "Voir les lives", "/live")],
    followUps: ["Comment faire un live ?", "Comment vendre sur Kuetu Shop ?"],
  },
  {
    id: "creator",
    keys: [/createur|influenceu|artiste|gagner de l argent|monetis|abonnes|flash pub/],
    answer: () =>
      "Créateurs et artistes : publie des vidéos, fais des lives et gagne des abonnés. Avec le badge Influenceur, tu reçois des cadeaux et de la pub rémunérée ; les artistes peuvent aussi vendre des billets de concert.",
    links: [route("creator", "Studio créateur", "/creator")],
    followUps: ["Comment faire un live ?", "Comment acheter un billet ?"],
  },
  {
    id: "events",
    keys: [/billet|ticket|concert|evenement|spectacle/],
    answer: () =>
      "Billets : achète ta place dans l’app, ton billet (QR) est dans ton profil et il est scanné à l’entrée.",
    links: [route("tickets", "Billets / concerts", "/tickets")],
    followUps: ["Quels moyens de paiement ?"],
  },
  {
    id: "courier",
    keys: [/devenir livreur|livreur partenaire|faire des livraisons|courses/],
    answer: () =>
      "Les Business travaillent avec leurs livreurs Kuetu Shop. Tes gains de livraison arrivent dans Livraisons, dans ton portefeuille, et se retirent vers Mobile Money.",
    links: [route("courier", "Espace livreur", "/courier")],
    followUps: ["Comment retirer mes gains ?"],
  },
  {
    id: "account",
    keys: [/mot de passe|compte|connexion|connecter|inscri|supprimer mon compte|profil|notification/],
    answer: () =>
      "Ton compte se gère dans Profil → Réglages : infos, sécurité, notifications et confidentialité. La connexion se fait par téléphone, e-mail ou compte Google/Facebook.",
    links: [route("profile", "Mon profil", "/profile")],
    followUps: ["C’est quoi Kuetu Shop ?"],
  },
];

const GREETING = /^(salut|bonjour|bonsoir|hello|hi|coucou|yo|mbote|slt|bjr)\b/;
const THANKS = /^(merci|thanks|super|top|parfait|ok merci|cool)\b/;

async function ownsShop(userId: string) {
  const { where } = await managedShopsWhere(userId);
  return Boolean(await withDbRetry(() => prisma.shop.findFirst({ where, select: { id: true } })));
}

export async function feeFacts(userId?: string | null): Promise<FeeFacts> {
  const [s, seller] = await Promise.all([getPlatformFeeSettings(), userId ? ownsShop(userId) : false]);
  const pct = (bps: number) => Math.round(bps) / 100;
  return {
    depositPct: pct(s.depositFeeBps),
    withdrawPct: pct(s.withdrawFeeBps),
    externalPct: pct(s.transferExternalFeeBps),
    internalPct: pct(s.transferInternalFeeBps),
    salePct: seller ? pct(s.saleFeeBpsDefault) : null,
  };
}

export function smallTalk(message: string) {
  const text = normalizeText(message);
  if (GREETING.test(text) && text.split(" ").length <= 3) {
    return {
      reply:
        "Bonjour ! 👋 Je suis l’assistant Kuetu Shop. Je peux trouver un produit, te parler d’un Business, ou t’expliquer comment acheter, payer, vendre ou te faire livrer.",
      followUps: [
        "C’est quoi Kuetu Shop ?",
        "Trouve-moi un smartphone",
        "Comment acheter un produit ?",
      ],
    };
  }
  if (THANKS.test(text) && text.split(" ").length <= 4) {
    return {
      reply: "Avec plaisir ! Autre chose ?",
      followUps: ["Trouve-moi un produit", "Comment se passe la livraison ?"],
    };
  }
  return null;
}

/** Meilleur sujet pour la question (ou null si c'est une recherche produit). */
export function matchTopic(message: string) {
  const text = normalizeText(message);
  let best: { topic: KnowledgeTopic; score: number } | null = null;
  for (const topic of TOPICS) {
    let score = 0;
    for (const key of topic.keys) {
      // Toutes les occurrences comptent (« payer à la livraison » = paiement).
      for (const m of text.matchAll(new RegExp(key.source, "g"))) {
        score += m[0].length;
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { topic, score };
  }
  return best?.topic ?? null;
}
