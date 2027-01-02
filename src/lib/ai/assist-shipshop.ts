import {
  type AssistLink,
  type AssistProduct,
  containsOr,
  coreTerms,
  detectIntent,
  extractSearchTerms,
  searchCatalogProducts,
} from "@/lib/ai/catalog-chat";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  feeFacts,
  matchTopic,
  normalizeText,
  smallTalk,
} from "@/lib/ai/shipshop-knowledge";
import { answerProductQuestion, answerShopQuestion } from "@/lib/ai/shop-answers";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { OPEN_SHOP } from "@/lib/shop-open";
import { orderStep } from "@/lib/order-step";
import { mediaCoverUrl } from "@/lib/media";

export async function searchEverything(
  message: string,
  opts: { userId?: string | null; take?: number } = {},
) {
  const take = opts.take ?? 6;
  const intent = detectIntent(message);
  const terms = extractSearchTerms(message);
  const lower = message.toLowerCase();

  const links: AssistLink[] = [];
  let products: AssistProduct[] = [];
  const bits: string[] = [];

  const wantProducts =
    intent.product ||
    (!intent.shop &&
      !intent.live &&
      !intent.challenge &&
      !intent.event &&
      !intent.order &&
      !intent.buyer);

  if (wantProducts || /robe|smartphone|phone|article|produit/i.test(lower)) {
    const found = await searchCatalogProducts(message, take);
    products = found.products.map((p) => ({
      id: p.id,
      title: p.title,
      priceCents: p.priceCents,
      currency: p.currency,
      quantity: p.quantity,
      category: p.category,
      images: p.images,
    }));
    for (const p of found.products) {
      links.push({
        id: p.id,
        kind: "product",
        title: p.title,
        subtitle: `${p.shop.name} · ${p.category}`,
        href: `/product/${p.id}`,
        imageUrl: mediaCoverUrl(p.images),
      });
      if (p.shop?.slug) {
        links.push({
          id: `shop:${p.shop.id}`,
          kind: "shop",
          title: p.shop.name,
          subtitle: "Business du vendeur",
          href: `/shop/${p.shop.slug}`,
          imageUrl: p.shop.logoUrl,
        });
      }
    }
    if (products.length) {
      bits.push(
        found.usedFallback
          ? "Pas de correspondance exacte — voici des idées proches :"
          : found.terms.length
            ? `${products.length} résultat${products.length > 1 ? "s" : ""} pour « ${found.terms[0]} »`
            : "Voici ce que j’ai trouvé :",
      );
    }
  }

  if (intent.shop || intent.buyer || /boutique|business|vendeur/i.test(lower)) {
    const shopWhere = containsOr(terms, ["name", "slug", "description"]);
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: {
          ...OPEN_SHOP,
          ...(shopWhere ?? {}),
        },
        orderBy: { updatedAt: "desc" },
        take: 5,
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
          description: true,
          owner: { select: { id: true, name: true } },
        },
      }),
    );
    if (shops.length) {
      bits.push(`${shops.length} Business / vendeur(s) :`);
      for (const shop of shops) {
        links.push({
          id: shop.id,
          kind: "shop",
          title: shop.name,
          subtitle: shop.owner?.name
            ? `Vendeur · ${shop.owner.name}`
            : (shop.description?.slice(0, 80) ?? "Business Kuetu Shop"),
          href: `/shop/${shop.slug}`,
          imageUrl: shop.logoUrl,
        });
      }
    } else if (intent.shop) {
      bits.push(
        "Aucun Business ne correspond exactement — essayez le nom exact du vendeur.",
      );
    }
  }

  if (intent.live || /live|direct/i.test(lower)) {
    const lives = await withDbRetry(() =>
      prisma.creatorLive.findMany({
        where: {
          status: { in: ["LIVE", "PAUSED"] },
          OR: terms.length
            ? terms.flatMap((term) => [
                { title: { contains: term, mode: "insensitive" as const } },
                {
                  user: {
                    name: { contains: term, mode: "insensitive" as const },
                  },
                },
              ])
            : undefined,
        },
        orderBy: { startedAt: "desc" },
        take: 5,
        select: {
          id: true,
          title: true,
          status: true,
          user: { select: { name: true } },
          product: { select: { images: true } },
        },
      }),
    );
    if (lives.length) {
      bits.push(`${lives.length} live(s) en cours :`);
      for (const live of lives) {
        links.push({
          id: live.id,
          kind: "live",
          title: live.title,
          subtitle: `${live.user.name} · ${live.status === "PAUSED" ? "En pause" : "En direct"}`,
          href: `/live/${live.id}`,
          imageUrl: mediaCoverUrl(live.product?.images ?? []),
        });
      }
    } else if (intent.live) {
      bits.push("Pas de live ouvert pour l’instant — regardez l’accueil.");
      links.push({
        id: "lives",
        kind: "route",
        title: "Voir les lives",
        href: "/live",
      });
    }
  }

  if (intent.challenge || /challenge|d[eé]fi/i.test(lower)) {
    const now = new Date();
    const challenges = await withDbRetry(() =>
      prisma.dailyChallenge.findMany({
        where: {
          programmed: true,
          startsAt: { lte: now },
          endsAt: { gte: now },
          OR: terms.length
            ? terms.flatMap((term) => [
                { title: { contains: term, mode: "insensitive" as const } },
                { body: { contains: term, mode: "insensitive" as const } },
                { category: { contains: term, mode: "insensitive" as const } },
              ])
            : undefined,
        },
        orderBy: { endsAt: "asc" },
        take: 5,
        select: {
          id: true,
          title: true,
          category: true,
          eventId: true,
          productId: true,
        },
      }),
    );
    if (challenges.length) {
      bits.push(`${challenges.length} challenge(s) actifs :`);
      for (const row of challenges) {
        const href = row.eventId
          ? `/events/${row.eventId}`
          : row.productId
            ? `/product/${row.productId}`
            : "/(tabs)";
        links.push({
          id: row.id,
          kind: "challenge",
          title: row.title,
          subtitle: row.category ?? "Challenge",
          href,
        });
      }
    } else if (intent.challenge) {
      bits.push("Aucun challenge programmé pour le moment.");
    }
  }

  if (intent.event || /concert|billet|ticket/i.test(lower)) {
    const events = await withDbRetry(() =>
      prisma.event.findMany({
        where: {
          status: "ON_SALE",
          endsAt: { gt: new Date() },
          OR: terms.length
            ? terms.flatMap((term) => [
                { title: { contains: term, mode: "insensitive" as const } },
                { city: { contains: term, mode: "insensitive" as const } },
                { venue: { contains: term, mode: "insensitive" as const } },
                {
                  organizerName: {
                    contains: term,
                    mode: "insensitive" as const,
                  },
                },
              ])
            : undefined,
        },
        orderBy: { startsAt: "asc" },
        take: 5,
        select: {
          id: true,
          title: true,
          city: true,
          venue: true,
          imageUrl: true,
          organizerName: true,
        },
      }),
    );
    const eventRows = events;

    if (eventRows.length) {
      bits.push(`${eventRows.length} concert(s) / événement(s) :`);
      for (const row of eventRows) {
        links.push({
          id: row.id,
          kind: "event",
          title: row.title,
          subtitle: `${row.organizerName} · ${row.venue}, ${row.city}`,
          href: `/events/${row.id}`,
          imageUrl: row.imageUrl,
        });
      }
    } else if (intent.event) {
      bits.push("Aucun événement trouvé — ouvrez Billets.");
      links.push({
        id: "tickets",
        kind: "route",
        title: "Billets / concerts",
        href: "/tickets",
      });
    }
  }

  if ((intent.order || intent.buyer) && opts.userId) {
    const orders = await withDbRetry(() =>
      prisma.order.findMany({
        where: {
          OR: [
            { buyerId: opts.userId! },
            { shop: { ownerUserId: opts.userId! } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: {
          id: true,
          totalCents: true,
          status: true,
          fulfillmentType: true,
          deliveryStage: true,
          courierId: true,
          product: { select: { title: true, images: true } },
          shop: { select: { name: true } },
          buyer: { select: { name: true } },
        },
      }),
    );
    if (orders.length) {
      bits.push(`${orders.length} commande(s) récente(s) :`);
      for (const order of orders) {
        links.push({
          id: order.id,
          kind: "order",
          title: order.product.title,
          subtitle: `${order.shop.name} · ${order.buyer.name} · ${dictionaries.fr.orderStatus[orderStep(order)]}`,
          href: `/orders/${order.id}`,
          imageUrl: mediaCoverUrl(order.product.images),
        });
      }
    } else if (intent.order) {
      bits.push("Aucune commande liée à votre compte pour l’instant.");
      links.push({
        id: "orders",
        kind: "route",
        title: "Mes commandes",
        href: "/orders",
      });
    }
  } else if (intent.order && !opts.userId) {
    bits.push("Connectez-vous pour voir vos commandes.");
  }

  if (intent.wanted) {
    links.push({
      id: "wanted",
      kind: "route",
      title: "Je cherche",
      subtitle: "Créer ou suivre une demande",
      href: "/(tabs)/publish?mode=wanted",
    });
  }

  const seen = new Set<string>();
  const uniqueLinks = links.filter((link) => {
    const key = `${link.kind}:${link.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (!products.length && !uniqueLinks.length) {
    return {
      reply:
        "Je n’ai rien trouvé pour ça. Essaie un autre mot (ex. « robe wax », « écouteurs »), ou publie un « Je cherche » : les vendeurs te répondront.",
      products: [],
      links: [
        {
          id: "discover",
          kind: "route" as const,
          title: "Découvrir",
          href: "/(tabs)/boutique",
        },
        {
          id: "wanted",
          kind: "route" as const,
          title: "Je cherche",
          subtitle: "Publie ton besoin, les vendeurs répondent",
          href: "/(tabs)/publish?mode=wanted",
        },
      ] satisfies AssistLink[],
      provider: "catalog",
    };
  }

  const reply = bits.join("\n") || "Voici ce que j’ai trouvé.";

  return {
    reply,
    products,
    links: uniqueLinks.slice(0, 12),
    provider: "catalog",
  };
}


export type AssistFocus = {
  shopSlug?: string | null;
  productId?: string | null;
  /** Dernière recherche produit (pour « moins cher », « d'autres »). */
  lastQuery?: string | null;
};

/** « Trouve-moi des écouteurs » → « écouteurs » (pour les relances). */
function cleanQuery(message: string) {
  return (
    message
      .replace(/^\s*(trouve|montre|cherche|donne|propose)[- ]?(moi|nous)?\s*/i, "")
      .replace(/^\s*(je (veux|cherche|voudrais)|il me faut)\s*/i, "")
      .replace(/^\s*(des|du|de la|de l'|un|une|les|le|la)\s+/i, "")
      .replace(/[?!.]+$/, "")
      .trim() || message
  );
}

const CHEAPER = /moins cher|pas cher|petit prix|plus abordable|budget serre|bon marche/;
const MORE = /^(d autres|autres|encore|plus de choix|autre chose|montre-moi d autres)/;

const SEARCH_FOLLOW_UPS = [
  "Montre-moi moins cher",
  "Comment acheter un produit ?",
  "Le Business est-il vérifié ?",
];

/**
 * Assistant Kuetu Shop : 1) politesse, 2) question sur la boutique / le produit
 * ouvert, 3) fonctionnement de l'app (base de connaissances), 4) recherche
 * catalogue, boutiques, lives, billets, commandes.
 */
export async function assistShipShop(
  message: string,
  opts: { userId?: string | null; take?: number; focus?: AssistFocus } = {},
) {
  const focus = opts.focus ?? {};
  const talk = smallTalk(message);
  if (talk) {
    return {
      reply: talk.reply,
      products: [] as AssistProduct[],
      links: [] as AssistLink[],
      followUps: talk.followUps,
      focus,
      provider: "knowledge",
    };
  }

  const product = await answerProductQuestion(message, focus.productId);
  if (product) {
    return { ...product, focus: { ...focus, ...product.focus }, provider: "knowledge" };
  }

  const shop = await answerShopQuestion(message, focus.shopSlug);
  if (shop) {
    return { ...shop, focus: { ...focus, ...shop.focus }, provider: "knowledge" };
  }

  // Relances sur la dernière recherche : « moins cher », « d'autres ».
  const plain = normalizeText(message);
  if (focus.lastQuery && (CHEAPER.test(plain) || MORE.test(plain))) {
    const cheaper = CHEAPER.test(plain);
    const wide = await searchEverything(focus.lastQuery, { ...opts, take: 24 });
    const sorted = cheaper
      ? [...wide.products].sort((a, b) => a.priceCents - b.priceCents)
      : wide.products.slice(6);
    const picked = sorted.slice(0, 6);
    if (picked.length) {
      return {
        reply: cheaper
          ? `Les prix les plus bas pour « ${focus.lastQuery} » :`
          : `D’autres idées pour « ${focus.lastQuery} » :`,
        products: picked,
        links: wide.links.filter(
          (l) => l.kind !== "product" || picked.some((p) => p.id === l.id),
        ),
        followUps: ["Comment acheter un produit ?", "Le Business est-il vérifié ?"],
        focus,
        provider: "catalog",
      };
    }
  }

  const topic = matchTopic(message);
  if (topic) {
    const fees = await feeFacts(opts.userId);
    return {
      reply: topic.answer(fees),
      products: [] as AssistProduct[],
      links: topic.links,
      followUps: topic.followUps,
      focus,
      provider: "knowledge",
    };
  }

  // Demande de recherche sans aucun mot-clé (« aide-moi à trouver un
  // produit ») : on guide au lieu d'afficher des articles au hasard.
  if (!coreTerms(message).length && !detectIntent(message).live && !detectIntent(message).event) {
    return {
      reply:
        "Avec plaisir ! Dis-moi ce que tu cherches : un type d’article, une marque, une couleur ou ton budget (ex. « robe wax moins de 30 $ »).",
      products: [] as AssistProduct[],
      links: [] as AssistLink[],
      followUps: ["Smartphone", "Robe wax", "Écouteurs", "Parfum"],
      focus,
      provider: "knowledge",
    };
  }

  // « moins cher » après une recherche : même recherche, tri prix croissant.
  const result = await searchEverything(message, opts);
  const firstShop = result.links.find((l) => l.kind === "shop");
  return {
    ...result,
    followUps: result.products.length
      ? SEARCH_FOLLOW_UPS
      : ["C’est quoi Kuetu Shop ?", "Comment fonctionne Je cherche ?"],
    focus: {
      ...focus,
      shopSlug: firstShop ? firstShop.href.replace("/shop/", "") : focus.shopSlug,
      lastQuery: result.products.length ? cleanQuery(message) : focus.lastQuery,
    },
  };
}
