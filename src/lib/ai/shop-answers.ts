import type { AssistLink, AssistProduct } from "@/lib/ai/catalog-chat";
import { normalizeText } from "@/lib/ai/shipshop-knowledge";
import { trustWords } from "@/lib/business/shop-words";
import { prisma, withDbRetry } from "@/lib/prisma";
import { OPEN_SHOP } from "@/lib/shop-open";
import { mediaCoverUrl } from "@/lib/media";

/** Sous-questions sur une boutique précise. */
const SHOP_ASK = {
  hours: /ouvert|ferme|horaire|heure|aujourd hui|dimanche|samedi|quand/,
  trust: /verifie|fiable|serieux|confiance|arnaque|badge|vrai/,
  products: /vend quoi|vend-elle|elle vend|il vend|que vend|qu est ce qu (il|elle) vend|ses produits|ses articles|son catalogue/,
  where: /ou (est|se trouve)|adresse|situe|localisation|carte|quartier|commune/,
  delivery: /livr/,
  contact: /contacter|ecrire|message|numero|telephone|appeler/,
};
const SHOP_WORD = /boutique|business|vendeur|vendeuse|magasin|shop|cette boutique|ce vendeur/;

/** Sous-questions sur le produit affiché. */
const PRODUCT_ASK =
  /ce produit|cet article|disponible|dispo|en stock|il en reste|reste-t-il|quel prix|son prix|combien (coute|ca coute|il coute|elle coute)|taille|couleur|garantie|est-il neuf|etat|original/;

const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const TZ = "Africa/Kinshasa";

const shopSelect = {
  id: true,
  name: true,
  slug: true,
  logoUrl: true,
  description: true,
  alwaysOpen: true,
  hoursStart: true,
  hoursEnd: true,
  workDays: true,
  businessType: { select: { id: true, label: true } },
  owner: { select: { sellerKyc: { select: { status: true } } } },
  _count: {
    select: {
      followers: true,
      products: { where: { status: "ACTIVE" as const } },
    },
  },
} as const;

type ShopRow = NonNullable<
  Awaited<ReturnType<typeof findShopBySlug>>
>;

async function findShopBySlug(slug: string) {
  return withDbRetry(() =>
    prisma.shop.findFirst({
      where: { slug, ...OPEN_SHOP },
      select: shopSelect,
    }),
  );
}

/** Boutique citée par son nom dans la question (« la boutique Kitoko »). */
async function findShopByName(message: string) {
  const text = normalizeText(message);
  const words = text
    .replace(/[^a-z0-9 ]/g, " ")
    .split(" ")
    .filter((w) => w.length >= 4 && !/boutique|business|vendeur|magasin|shop|est-ce|cette/.test(w));
  if (!words.length) return null;
  const rows = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        ...OPEN_SHOP,
        OR: words.map((w) => ({ name: { contains: w, mode: "insensitive" as const } })),
      },
      take: 8,
      select: shopSelect,
    }),
  );
  let best: { row: (typeof rows)[number]; score: number } | null = null;
  for (const row of rows) {
    const name = normalizeText(row.name);
    const score = words.filter((w) => name.includes(w)).length;
    if (!best || score > best.score) best = { row, score };
  }
  return best && best.score > 0 ? best.row : null;
}

function nowInKinshasa() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

function toMinutes(hhmm: string | null) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function hoursText(shop: ShopRow) {
  if (shop.alwaysOpen) return { open: true, text: "ouverte 24 h/24, 7 j/7" };
  const days = Array.isArray(shop.workDays)
    ? (shop.workDays as unknown[]).filter((d): d is number => typeof d === "number")
    : [];
  const start = toMinutes(shop.hoursStart);
  const end = toMinutes(shop.hoursEnd);
  if (start == null || end == null) return { open: null, text: "horaires non renseignés" };
  const now = nowInKinshasa();
  const today = days.length === 0 || days.includes(now.day);
  const open = today && now.minutes >= start && now.minutes < end;
  const dayLabel =
    days.length === 0 || days.length === 7
      ? "tous les jours"
      : days.length === 6 && !days.includes(0)
        ? "du lundi au samedi"
        : days.map((d) => DAYS[d]).join(", ");
  return { open, text: `${dayLabel}, de ${shop.hoursStart} à ${shop.hoursEnd}` };
}

function shopLinks(shop: ShopRow): AssistLink[] {
  return [
    {
      id: `shop:${shop.id}`,
      kind: "shop",
      title: shop.name,
      subtitle: "Voir le Business",
      href: `/shop/${shop.slug}`,
      imageUrl: shop.logoUrl,
    },
  ];
}

export type FocusAnswer = {
  reply: string;
  links: AssistLink[];
  products: AssistProduct[];
  followUps: string[];
  focus: { shopSlug?: string; productId?: string };
};

/**
 * Question sur une boutique : celle du contexte (page ouverte / question
 * précédente) ou celle citée par son nom.
 */
export async function answerShopQuestion(
  message: string,
  focusSlug?: string | null,
): Promise<FocusAnswer | null> {
  const text = normalizeText(message);
  const asks = Object.entries(SHOP_ASK)
    .filter(([, re]) => re.test(text))
    .map(([key]) => key as keyof typeof SHOP_ASK);
  const mentionsShop = SHOP_WORD.test(text);
  if (!asks.length && !mentionsShop) return null;

  const byName = mentionsShop || !focusSlug ? await findShopByName(message) : null;
  // Sans sous-question précise, il faut que la boutique soit citée par son nom
  // (sinon « comment ouvrir ma boutique » répondrait sur la boutique ouverte).
  if (!asks.length && !byName) return null;
  // « Comment se passe la livraison ? » sans parler de la boutique : réponse
  // générale (base de connaissances), plus complète.
  if (!mentionsShop && !byName && asks.every((k) => k === "delivery" || k === "contact")) {
    return null;
  }
  const shop = byName ?? (focusSlug ? await findShopBySlug(focusSlug) : null);
  if (!shop) return null;

  const verified = shop.owner?.sellerKyc?.status === "APPROVED";
  const hours = hoursText(shop);
  const lines: string[] = [];
  const want = asks.length ? asks : (["trust", "hours", "products"] as const);

  for (const ask of want) {
    if (ask === "hours") {
      lines.push(
        hours.open === null
          ? `🕒 ${shop.name} n’a pas encore indiqué ses horaires.`
          : `🕒 ${hours.open ? "Ouverte maintenant" : "Fermée en ce moment"} — ${hours.text}.`,
      );
    } else if (ask === "trust") {
      lines.push(
        verified
          ? `✅ ${trustWords(shop.businessType).verifiedShort} : l’identité du vendeur a été contrôlée par Kuetu Shop.`
          : `⚠️ ${trustWords(shop.businessType).unverifiedShort}. Tu restes protégé si tu paies dans l’app : le vendeur n’est payé qu’après ta confirmation de réception.`,
      );
    } else if (ask === "products") {
      lines.push(
        `🛍️ ${shop._count.products} article${shop._count.products > 1 ? "s" : ""} en vente · ${shop._count.followers} abonné${shop._count.followers > 1 ? "s" : ""}.`,
      );
    } else if (ask === "where") {
      lines.push("📍 L’emplacement du Business est sur sa page (carte et itinéraire).");
    } else if (ask === "delivery") {
      lines.push(
        "🚚 Les frais et options (livraison ou retrait au Business) s’affichent au moment de payer, selon ton adresse.",
      );
    } else if (ask === "contact") {
      lines.push("💬 Touche Message sur la page du Business : la conversation reste dans Kuetu Shop.");
    }
  }
  if (!asks.length && shop.description) lines.unshift(shop.description);

  let products: AssistProduct[] = [];
  if (want.includes("products")) {
    const rows = await withDbRetry(() =>
      prisma.product.findMany({
        where: { shopId: shop.id, status: "ACTIVE" },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: {
          id: true,
          title: true,
          priceCents: true,
          currency: true,
          quantity: true,
          category: true,
          images: true,
        },
      }),
    );
    products = rows;
  }

  return {
    reply: `${shop.name}\n${lines.join("\n")}`,
    links: shopLinks(shop),
    products,
    followUps: [
      ...(want.includes("hours") ? [] : ["Est-elle ouverte maintenant ?"]),
      ...(want.includes("trust") ? [] : ["Est-elle vérifiée ?"]),
      ...(want.includes("products") ? [] : ["Qu’est-ce qu’elle vend ?"]),
      "Comment se passe la livraison ?",
    ].slice(0, 3),
    focus: { shopSlug: shop.slug },
  };
}

/** Question sur le produit ouvert (« il est dispo ? », « quel prix ? »). */
export async function answerProductQuestion(
  message: string,
  productId?: string | null,
): Promise<FocusAnswer | null> {
  if (!productId) return null;
  const text = normalizeText(message);
  if (!PRODUCT_ASK.test(text)) return null;
  const p = await withDbRetry(() =>
    prisma.product.findFirst({
      where: { id: productId, shop: OPEN_SHOP },
      select: {
        id: true,
        title: true,
        priceCents: true,
        compareAtCents: true,
        promoPercent: true,
        currency: true,
        quantity: true,
        status: true,
        category: true,
        images: true,
        description: true,
        shop: { select: { slug: true, name: true } },
      },
    }),
  );
  if (!p) return null;
  const money = (cents: number) =>
    `${(cents / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${p.currency === "USD" ? "$US" : p.currency}`;
  const out = p.status === "SOLD" || p.quantity <= 0;
  const lines = [
    `💰 Prix : ${money(p.priceCents)}${p.compareAtCents && p.compareAtCents > p.priceCents ? ` (au lieu de ${money(p.compareAtCents)}${p.promoPercent ? `, -${p.promoPercent} %` : ""})` : ""}.`,
    out
      ? "❌ Épuisé pour le moment — écris au vendeur ou publie un « Je cherche »."
      : p.quantity <= 3
        ? `⚡ Plus que ${p.quantity} en stock.`
        : "✅ Disponible.",
  ];
  if (/taille|couleur|garantie|neuf|etat|original/.test(text)) {
    lines.push(
      p.description?.trim()
        ? `ℹ️ ${p.description.trim().slice(0, 220)}`
        : "ℹ️ Le vendeur n’a pas précisé ce détail : demande-lui par message.",
    );
  }
  if (/livr/.test(text)) {
    lines.push("🚚 Les frais de livraison s’affichent au paiement selon ton adresse ; le retrait au Business est aussi possible.");
  }
  return {
    reply: `${p.title}\n${lines.join("\n")}`,
    links: [
      { id: p.id, kind: "product", title: p.title, subtitle: p.shop.name, href: `/product/${p.id}`, imageUrl: mediaCoverUrl(p.images) },
    ],
    products: [
      { id: p.id, title: p.title, priceCents: p.priceCents, currency: p.currency, quantity: p.quantity, category: p.category, images: p.images },
    ],
    followUps: ["Ce Business est-il vérifié ?", "Puis-je négocier le prix ?", "Comment acheter un produit ?"],
    focus: { productId: p.id, shopSlug: p.shop.slug },
  };
}
