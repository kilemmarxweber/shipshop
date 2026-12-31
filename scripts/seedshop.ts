/**
 * seedshop — 500 boutiques réalistes (RDC) avec les vraies photos/vidéos du
 * dossier d'uploads, pour remplir l'app (Découvrir, Pour toi, page boutique…).
 *
 *   pnpm seedshop                       → 500 boutiques (création + mise à jour)
 *   SEEDSHOP_COUNT=800 pnpm seedshop    → 800 boutiques
 *   pnpm seedshop --dry-run             → calcule tout, n'écrit rien (ni DB ni fichiers)
 *   pnpm seedshop --media-only          → prépare seulement posters vidéo + miniatures
 *   pnpm seedshop --no-media            → n'écrit que la base (fichiers déjà prêts)
 *   pnpm seedshop --reset               → supprime uniquement les boutiques seedshop
 *   SEEDSHOP_WIPE_CONFIRM=TRUNCATE pnpm seedshop --wipe-all
 *                                       → PROD : pg_dump, puis TRUNCATE … CASCADE de
 *                                         toutes les boutiques (vraies comprises),
 *                                         articles, commandes, billets, pubs… puis seed
 *
 * Musique : 24 vrais morceaux (Jamendo, CC BY / CC BY-SA, cf. seedshop-music.json)
 * téléchargés une fois, coupés en extraits de 60 s → `music-<clé>.mp3` dans le
 * dossier d'uploads (à copier sur le VPS avec le reste). Les articles photo
 * reçoivent un son selon leur type, avec quelques tubes très utilisés (onglet
 * « populaires ») ; les 6 derniers morceaux sont datés de ces derniers jours.
 *
 * Médias : lus dans UPLOAD_DIR (Windows : C:/chipshop-uploads, VPS :
 * /var/www/chipshop-uploads). Les noms de fichiers d'origine sont gardés ; en
 * base les URLs sont `/uploads/<nom encodé>` (espaces → %20). Le script crée à
 * côté des originaux :
 *   - `<vidéo>.jpg`                 poster (convention videoPosterUrl)
 *   - `.thumbs/<w>/<fichier>.webp`  miniatures 240/360/480/720 (comme /api/uploads)
 * Copier le dossier entier (y compris `.thumbs`) sur le VPS suffit.
 *
 * Boutiques : ~60 % vérifiées (KYC APPROVED : plus d'articles, réseaux complets,
 * ShipPro pour certaines), ~40 % non vérifiées (KYC PENDING / DRAFT / NONE /
 * REJECTED, 5 à 7 articles). Chaque boutique : enseigne, vendeur·se, téléphone
 * +243, lien WhatsApp, adresse (avenue, quartier, commune, ville) dans une
 * vingtaine de villes congolaises.
 *
 * Top boutiques (~20 % des vérifiées) : >= 35 % d'articles en promo et 24 à 70
 * commandes livrées simulées (acheteurs = autres vendeurs seedshop) → 5 étoiles.
 *
 * Extras : taux de change du jour par boutique (~25 % affichées en CDF), 12
 * événements avec billetterie (types, billets vendus avec QR signé), pubs
 * (campagnes FEED des événements, stories Découvrir, boosts sponsorisés).
 *
 * Mise à jour, pas écrasement : identifiants fixes (préfixe `seedshop_`).
 * Les lignes seedshop existantes sont mises à jour, les manquantes créées.
 * Les articles seedshop devenus inutiles passent en HIDDEN (jamais supprimés :
 * ils peuvent avoir des commandes). Aucune donnée hors `seedshop_` n'est touchée.
 */
import "dotenv/config";
import { execFile } from "child_process";
import { existsSync, readFileSync } from "fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import sharp from "sharp";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { KINSHASA_COMMUNES } from "../src/lib/kinshasa-geo";
import { buildTicketQrPayload, signTicketHmac } from "../src/lib/tickets/qr";
import { eventPosterUrl } from "../src/lib/tickets/posters";
import {
  BRAND_WORDS,
  CATALOG,
  CONGO_CITIES,
  FIRST_NAMES_F,
  FIRST_NAMES_M,
  KINSHASA_WEIGHT,
  LAST_NAMES,
  PHONE_PREFIXES,
  SHOP_NAME_PATTERNS,
  SHOP_PITCH,
  SHOP_TYPES,
  SEED_EVENTS,
  SEED_STORIES,
  type CatalogItem,
  type CatalogKind,
} from "./seedshop-data";

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");
const MEDIA_ONLY = args.has("--media-only");
const NO_MEDIA = args.has("--no-media");
const WIPE_ALL = args.has("--wipe-all");

const COUNT = Math.max(1, Number(process.env.SEEDSHOP_COUNT ?? 500) || 500);
const BATCH = 50;
const ID = "seedshop_";
const EMAIL_DOMAIN = "seedshop.test";
const VERIFIED_RATIO = 0.6;
/** Part des boutiques vérifiées qui deviennent « top » (5 étoiles). */
const TOP_RATIO = 0.2;
/** Seuils de 5 étoiles (src/lib/shop-trust.ts) : >= 20 ventes, >= 30 % en promo. */
const TOP_MIN_SALES = 24;
const TOP_MAX_SALES = 70;
const TOP_PROMO_SHARE = 0.35;
const THUMB_WIDTHS = [240, 360, 480, 720];
const SLIDE_MOTIONS = ["zoom-in", "zoom-out", "pan-left", "pan-right", "pan-up"];

function uploadDir() {
  const configured = (process.env.UPLOAD_DIR ?? "").trim();
  const winPath = /^[A-Za-z]:[\\/]/.test(configured);
  if (configured && (process.platform === "win32" || !winPath)) return path.resolve(configured);
  return process.platform === "win32" ? "C:\\chipshop-uploads" : "/var/www/chipshop-uploads";
}
const MEDIA_DIR = uploadDir();
const PUBLIC_PREFIX = (process.env.NEXT_PUBLIC_UPLOAD_URL || "/uploads").replace(/\/+$/, "");

/** URL publique : nom d'origine encodé (espaces, parenthèses) → sûr dans src et url(). */
function publicUrl(file: string) {
  const encoded = encodeURIComponent(file).replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `${PUBLIC_PREFIX}/${encoded}`;
}
const isVideo = (file: string) => /\.(mp4|webm|mov|m4v)$/i.test(file);
const posterName = (file: string) => file.replace(/\.[^.]+$/, ".jpg");

/* ------------------------------------------------------------------ */
/* Aléatoire déterministe                                              */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
type R = () => number;
const pick = <T,>(r: R, list: readonly T[]) => list[Math.floor(r() * list.length)]!;
const int = (r: R, min: number, max: number) => min + Math.floor(r() * (max - min + 1));
function weighted<T>(r: R, items: readonly T[], weight: (t: T) => number): T {
  const total = items.reduce((s, t) => s + weight(t), 0);
  let x = r() * total;
  for (const t of items) {
    x -= weight(t);
    if (x < 0) return t;
  }
  return items[items.length - 1]!;
}
function shuffle<T>(r: R, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/* ------------------------------------------------------------------ */
/* Adresses                                                            */
/* ------------------------------------------------------------------ */

const KIN_COORDS: Record<string, { lat: number; lng: number }> = {
  Gombe: { lat: -4.305, lng: 15.311 }, Barumbu: { lat: -4.31, lng: 15.32 },
  Kinshasa: { lat: -4.3276, lng: 15.3136 }, Lingwala: { lat: -4.32, lng: 15.3 },
  Kintambo: { lat: -4.33, lng: 15.27 }, "Kasa-Vubu": { lat: -4.335, lng: 15.29 },
  Kalamu: { lat: -4.34, lng: 15.3 }, "Ngiri-Ngiri": { lat: -4.345, lng: 15.285 },
  Bandalungwa: { lat: -4.34, lng: 15.27 }, Selembao: { lat: -4.37, lng: 15.26 },
  Bumbu: { lat: -4.36, lng: 15.28 }, Makala: { lat: -4.365, lng: 15.295 },
  Ngaba: { lat: -4.38, lng: 15.31 }, Limete: { lat: -4.36, lng: 15.34 },
  Matete: { lat: -4.39, lng: 15.34 }, Lemba: { lat: -4.4, lng: 15.32 },
  Ngaliema: { lat: -4.34, lng: 15.25 }, "Mont-Ngafula": { lat: -4.42, lng: 15.27 },
  Kisenso: { lat: -4.41, lng: 15.36 }, Masina: { lat: -4.38, lng: 15.4 },
  Ndjili: { lat: -4.4, lng: 15.38 }, Kimbanseke: { lat: -4.42, lng: 15.42 },
  Nsele: { lat: -4.38, lng: 15.5 }, Maluku: { lat: -4.2, lng: 15.55 },
};

type Address = {
  city: string;
  commune: string;
  quartier: string;
  avenue: string;
  number: number;
  lat: number;
  lng: number;
  line: string;
};

const CITY_CHOICES = [
  { name: "Kinshasa", weight: KINSHASA_WEIGHT },
  ...CONGO_CITIES.map((c) => ({ name: c.name, weight: c.weight })),
];

function address(r: R): Address {
  const cityName = weighted(r, CITY_CHOICES, (c) => c.weight).name;
  const number = int(r, 1, 240);
  if (cityName === "Kinshasa") {
    const commune = pick(r, KINSHASA_COMMUNES);
    const quartier = pick(r, commune.quartiers);
    const avenue = pick(r, commune.avenues);
    const base = KIN_COORDS[commune.name] ?? KIN_COORDS.Kinshasa!;
    return {
      city: "Kinshasa", commune: commune.name, quartier, avenue, number,
      lat: base.lat + (r() - 0.5) * 0.02, lng: base.lng + (r() - 0.5) * 0.02,
      line: `N° ${number}, Av. ${avenue}, Q. ${quartier}, C. ${commune.name}, Kinshasa`,
    };
  }
  const city = CONGO_CITIES.find((c) => c.name === cityName)!;
  const commune = pick(r, city.communes);
  const quartier = pick(r, commune.quartiers);
  const avenue = pick(r, city.avenues);
  return {
    city: city.name, commune: commune.name, quartier, avenue, number,
    lat: city.lat + (r() - 0.5) * 0.03, lng: city.lng + (r() - 0.5) * 0.03,
    line: `N° ${number}, Av. ${avenue}, Q. ${quartier}, C. ${commune.name}, ${city.name}`,
  };
}

/* ------------------------------------------------------------------ */
/* Génération d'une boutique                                           */
/* ------------------------------------------------------------------ */

const BY_KIND = new Map<CatalogKind, CatalogItem[]>();
for (const item of CATALOG) {
  BY_KIND.set(item.kind, [...(BY_KIND.get(item.kind) ?? []), item]);
}

type KycPlan = {
  status: "APPROVED" | "PENDING" | "DRAFT" | "NONE" | "REJECTED";
  rejectReason: string | null;
};

function kycPlan(r: R, verified: boolean): KycPlan {
  if (verified) return { status: "APPROVED", rejectReason: null };
  const status = weighted(
    r,
    [
      { s: "PENDING" as const, w: 45 },
      { s: "NONE" as const, w: 25 },
      { s: "DRAFT" as const, w: 20 },
      { s: "REJECTED" as const, w: 10 },
    ],
    (x) => x.w,
  ).s;
  return {
    status,
    rejectReason:
      status === "REJECTED"
        ? pick(r, [
            "Photo de la pièce d'identité illisible.",
            "Le selfie ne correspond pas à la pièce d'identité.",
            "Pièce d'identité expirée.",
          ])
        : null,
  };
}

type Plan = ReturnType<typeof planShop>;

/** Tout ce qui ne dépend que de l'index (les unicités sont réglées après). */
function planShop(i: number) {
  const r = rng(i * 7919 + 17);
  const n = String(i).padStart(4, "0");
  const verified = rng(i * 15485863)() < VERIFIED_RATIO;
  // Top boutique : vérifiée, beaucoup de ventes et de promos → 5 étoiles.
  const top = verified && rng(i * 104729)() < TOP_RATIO;
  const shopType = weighted(r, SHOP_TYPES, (t) => t.weight);
  const female = r() < 0.82;
  const first = pick(r, female ? FIRST_NAMES_F : FIRST_NAMES_M);
  const last = pick(r, LAST_NAMES);
  const addr = address(r);
  const phoneLocal = `${pick(r, PHONE_PREFIXES)}${String(int(r, 0, 9_999_999)).padStart(7, "0")}`;
  const kyc = kycPlan(r, verified);

  const word = pick(r, BRAND_WORDS);
  const pattern = pick(r, SHOP_NAME_PATTERNS[shopType.type] ?? SHOP_NAME_PATTERNS.femme!);
  const baseName = pattern
    .replace("{w}", word)
    .replace("{f}", first)
    .replace("{l}", last)
    .replace("{c}", addr.city);

  // Articles : tirés sans remise dans le pool du type de boutique.
  const pool = shuffle(r, shopType.pool.flatMap((k) => BY_KIND.get(k) ?? []));
  const wanted = verified ? int(r, 6, 12) : int(r, 5, 7);
  const items = pool.slice(0, Math.min(Math.max(5, wanted), pool.length));

  return {
    i, n, r, verified, top, shopType: shopType.type, female, first, last, addr,
    phoneLocal, kyc, baseName, items,
    ids: {
      user: `${ID}user_${n}`,
      org: `${ID}org_${n}`,
      member: `${ID}member_${n}`,
      kyc: `${ID}kyc_${n}`,
      shop: `${ID}shop_${n}`,
    },
  };
}

type Taken = { names: Set<string>; slugs: Set<string>; phones: Set<string> };

/** Rend nom, slug et téléphone uniques (entre seedshop et face aux vraies données). */
function resolveUnique(plans: Plan[], taken: Taken) {
  const names = new Set(taken.names);
  const slugs = new Set(taken.slugs);
  const phones = new Set(taken.phones);
  return plans.map((p) => {
    const candidates = [
      p.baseName,
      `${p.baseName} ${p.addr.city}`,
      `${p.baseName} ${p.addr.commune}`,
      `${p.baseName} ${p.addr.quartier}`,
    ];
    let name = candidates.find((c) => !names.has(c.toLowerCase()));
    for (let k = 2; !name; k += 1) {
      const c = `${p.baseName} ${p.addr.city} ${k}`;
      if (!names.has(c.toLowerCase())) name = c;
    }
    names.add(name.toLowerCase());

    let slug = slugify(name);
    for (let k = 2; slugs.has(slug); k += 1) slug = `${slugify(name)}-${k}`;
    slugs.add(slug);

    let local = p.phoneLocal;
    while (phones.has(`+243${local}`)) {
      local = `${local.slice(0, 2)}${String((Number(local.slice(2)) + 7919) % 10_000_000).padStart(7, "0")}`;
    }
    const phone = `+243${local}`;
    phones.add(phone);
    return { ...p, name, slug, phone };
  });
}

type Resolved = ReturnType<typeof resolveUnique>[number];

function prettyPhone(e164: string) {
  const d = e164.replace("+243", "");
  return `+243 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;
}

function socials(p: Resolved) {
  const r = rng(p.i * 2654435761);
  const handle = p.slug.replace(/-/g, "").slice(0, 24);
  const all = {
    tiktokUrl: `https://www.tiktok.com/@${handle}`,
    facebookUrl: `https://www.facebook.com/${handle}`,
    instagramUrl: `https://www.instagram.com/${handle}`,
    xUrl: `https://x.com/${handle.slice(0, 15)}`,
  };
  if (p.verified) {
    return { ...all, xUrl: r() < 0.35 ? all.xUrl : null };
  }
  const keep = int(r, 0, 2);
  const order = shuffle(r, ["tiktokUrl", "facebookUrl", "instagramUrl"] as const).slice(0, keep);
  return {
    tiktokUrl: order.includes("tiktokUrl") ? all.tiktokUrl : null,
    facebookUrl: order.includes("facebookUrl") ? all.facebookUrl : null,
    instagramUrl: order.includes("instagramUrl") ? all.instagramUrl : null,
    xUrl: null,
  };
}

function shopDescription(p: Resolved) {
  const r = rng(p.i * 104729);
  const pitch = pick(r, SHOP_PITCH[p.shopType] ?? SHOP_PITCH.femme!);
  const delivery =
    p.addr.city === "Kinshasa"
      ? "Livraison dans toutes les communes de Kinshasa."
      : `Livraison à ${p.addr.city} et environs.`;
  const wa = p.phone.replace("+", "");
  return [
    `${pitch} ${delivery}`,
    `📍 ${p.addr.line}`,
    `📞 ${prettyPhone(p.phone)} · WhatsApp : https://wa.me/${wa}`,
  ].join("\n");
}

const PRODUCT_LINES = [
  (city: string) => `Disponible tout de suite, livraison à ${city} sous 24 à 48 h.`,
  (city: string) => `Stock limité. Retrait en boutique à ${city} ou livraison.`,
  () => "Qualité vérifiée avant envoi, paiement sécurisé dans l'app.",
  () => "Très demandé en ce moment, réservez le vôtre par message.",
];

function rows(p: Resolved, now: Date) {
  const r = rng(p.i * 31337);
  const legalName = `${p.first} ${p.last}`;
  const social = socials(p);
  // Vérifiées plus anciennes (historique), non vérifiées plus récentes.
  const ageDays = p.verified ? int(r, 30, 420) : int(r, 1, 60);
  const created = new Date(now.getTime() - ageDays * 86_400_000 - p.i * 60_000);

  const user: Prisma.UserCreateManyInput = {
    id: p.ids.user,
    name: legalName,
    email: `seedshop-${p.n}@${EMAIL_DOMAIN}`,
    emailVerified: true,
    phone: p.phone,
    createdAt: created,
  };
  const org: Prisma.OrganizationCreateManyInput = {
    id: p.ids.org,
    name: p.name,
    slug: p.slug,
    createdAt: created,
  };
  const member: Prisma.MemberCreateManyInput = {
    id: p.ids.member,
    organizationId: p.ids.org,
    userId: p.ids.user,
    role: "owner",
  };
  const business = p.verified && r() < 0.55;
  const submitted = p.kyc.status !== "NONE" && p.kyc.status !== "DRAFT";
  const kyc: Prisma.SellerKycCreateManyInput = {
    id: p.ids.kyc,
    userId: p.ids.user,
    status: p.kyc.status,
    sellerType: p.kyc.status === "NONE" ? null : business ? "BUSINESS" : "INDIVIDUAL",
    legalName: p.kyc.status === "NONE" ? null : business ? `Ets ${p.last} ${p.addr.city}` : legalName,
    phone: p.kyc.status === "NONE" ? null : p.phone,
    submittedAt: submitted ? new Date(created.getTime() + 3_600_000) : null,
    reviewedAt:
      p.kyc.status === "APPROVED" || p.kyc.status === "REJECTED"
        ? new Date(created.getTime() + 2 * 86_400_000)
        : null,
    rejectReason: p.kyc.rejectReason,
  };

  const alwaysOpen = r() < (p.verified ? 0.3 : 0.1);
  const hoursStart = pick(r, ["07:30", "08:00", "08:30", "09:00"]);
  const hoursEnd = pick(r, ["18:00", "18:30", "19:00", "20:00"]);
  const products: Prisma.ProductCreateManyInput[] = p.items.map((item, k) => {
    const pr = rng(p.i * 1_000_003 + k * 97);
    const priceUsd = item.min + pr() * (item.max - item.min);
    const priceCents = Math.round(priceUsd * 2) * 50; // arrondi au 0,50 $
    const promoChance = p.top ? 0.5 : p.verified ? 0.4 : 0.2;
    const rolled = pr() < promoChance ? pick(pr, [10, 15, 20, 25, 30]) : null;
    // Top boutique : au moins 35 % des articles en promo.
    const forced = p.top && k < Math.ceil(p.items.length * TOP_PROMO_SHARE);
    const promo = rolled ?? (forced ? pick(pr, [10, 15, 20, 25]) : null);
    const hasVideo = item.files.some(isVideo);
    // Ordre des photos : la couverture change d'une boutique à l'autre.
    const start = Math.floor(pr() * item.files.length);
    const files = [...item.files.slice(start), ...item.files.slice(0, start)];
    const images = files.map(publicUrl);
    const colors = item.colors.length > 1 ? item.colors.filter(() => pr() < 0.8) : item.colors;
    const line = pick(pr, PRODUCT_LINES)(p.addr.city);
    const details = [
      colors.length ? `Couleurs : ${colors.join(", ")}.` : "",
      item.sizes.length ? `Tailles : ${item.sizes.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      id: `${ID}product_${p.n}_${k + 1}`,
      shopId: p.ids.shop,
      title: item.title,
      description: [details, line].filter(Boolean).join("\n"),
      priceCents: promo ? Math.round((priceCents * (1 - promo / 100)) / 50) * 50 : priceCents,
      compareAtCents: promo ? priceCents : null,
      promoPercent: promo,
      quantity: p.verified ? int(pr, 3, 40) : int(pr, 1, 10),
      currency: "USD",
      category: item.category,
      images,
      // Vidéo : son d'origine de la vidéo. Photos : diaporama + musique.
      imageMotions: hasVideo ? [] : images.map(() => pick(pr, SLIDE_MOTIONS)),
      soundtrackId: hasVideo ? null : chooseTrack(item.kind, pr),
      soundtrackStartMs: 0,
      colors: colors.length ? colors : item.colors,
      sizes: item.sizes,
      status: "ACTIVE",
      location: p.addr.line,
      creatorCommissionBps: p.verified && pr() < 0.4 ? pick(pr, [500, 800, 1000, 1500]) : 0,
      createdAt: new Date(created.getTime() + (k + 1) * 3_600_000 + Math.floor(pr() * 86_400_000 * Math.min(ageDays, 30))),
    };
  });

  const fxr = rng(p.i * 6151);
  const fx = {
    currency: fxr() < 0.25 ? "CDF" : "USD",
    cdfPerUsd: 2780 + Math.round(fxr() * 14) * 10,
    updatedAt: new Date(now.getTime() - Math.floor(fxr() * 2 * 86_400_000)),
  };
  const coverItem = p.items.find((it) => !it.files.some(isVideo)) ?? p.items[0]!;
  const coverFile = coverItem.files.some(isVideo) ? posterName(coverItem.files[0]!) : coverItem.files[0]!;
  const shop: Prisma.ShopCreateManyInput = {
    id: p.ids.shop,
    organizationId: p.ids.org,
    ownerUserId: p.ids.user,
    name: p.name,
    slug: p.slug,
    description: shopDescription(p),
    logoUrl: publicUrl(coverFile),
    lat: p.addr.lat,
    lng: p.addr.lng,
    isActive: true,
    alwaysOpen,
    hoursStart: alwaysOpen ? null : hoursStart,
    hoursEnd: alwaysOpen ? null : hoursEnd,
    workDays: alwaysOpen ? [0, 1, 2, 3, 4, 5, 6] : r() < 0.3 ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5, 6],
    // Taux du jour (change) : 1 $US ≈ 2 780–2 920 CDF, mis à jour récemment.
    currency: fx.currency,
    fxCdfPerUsd: fx.cdfPerUsd,
    fxKwPerUsd: 1,
    fxRateUpdatedAt: fx.updatedAt,
    proUntil: p.verified && r() < 0.25 ? new Date(now.getTime() + int(r, 30, 180) * 86_400_000) : null,
    ...social,
    createdAt: created,
  };

  return { user, org, member, kyc, shop, products };
}

/* ------------------------------------------------------------------ */
/* Médias : vérification, posters vidéo, miniatures                    */
/* ------------------------------------------------------------------ */

const run = promisify(execFile);

async function prepareMedia() {
  const files = [...new Set(CATALOG.flatMap((c) => c.files))];
  const missing = files.filter((f) => !existsSync(path.join(MEDIA_DIR, f)));
  console.log(`Médias : ${files.length} fichiers référencés dans ${MEDIA_DIR}.`);
  if (missing.length) {
    console.warn(`  ⚠ ${missing.length} fichier(s) absent(s) :\n    ${missing.join("\n    ")}`);
  }
  if (DRY || NO_MEDIA) return;

  // Posters vidéo (même nom, .jpg) : utilisés comme couverture/miniature.
  let posters = 0;
  for (const video of files.filter(isVideo)) {
    const src = path.join(MEDIA_DIR, video);
    const out = path.join(MEDIA_DIR, posterName(video));
    if (!existsSync(src) || existsSync(out)) continue;
    try {
      await run("ffmpeg", ["-v", "error", "-y", "-ss", "1", "-i", src, "-frames:v", "1", "-q:v", "3", out]);
      posters += 1;
    } catch (error) {
      console.warn(`  ⚠ poster impossible pour ${video} (ffmpeg installé ?)`, (error as Error).message);
    }
  }

  // Miniatures identiques à celles de /api/uploads (?w=…) : .thumbs/<w>/<nom>.webp
  const images = [
    ...files.filter((f) => !isVideo(f)),
    ...files.filter(isVideo).map(posterName),
  ].filter((f) => existsSync(path.join(MEDIA_DIR, f)));
  let thumbs = 0;
  for (const width of THUMB_WIDTHS) {
    const dir = path.join(MEDIA_DIR, ".thumbs", String(width));
    await mkdir(dir, { recursive: true });
    for (const file of images) {
      const out = path.join(dir, `${file}.webp`);
      if (existsSync(out) && (await stat(out)).size > 0) continue;
      await sharp(path.join(MEDIA_DIR, file), { failOn: "none" })
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 72 })
        .toFile(out);
      thumbs += 1;
    }
  }
  console.log(`  ${posters} poster(s) vidéo et ${thumbs} miniature(s) créés (.thumbs/${THUMB_WIDTHS.join(", ")}).`);
}

/* ------------------------------------------------------------------ */
/* Base de données                                                     */
/* ------------------------------------------------------------------ */

let prismaClient: PrismaClient | null = null;
function db() {
  prismaClient ??= new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
  });
  return prismaClient;
}

async function takenValues(): Promise<Taken> {
  const prisma = db();
  const [shops, orgs, users] = await Promise.all([
    prisma.shop.findMany({ where: { NOT: { id: { startsWith: ID } } }, select: { name: true, slug: true } }),
    prisma.organization.findMany({ where: { NOT: { id: { startsWith: ID } } }, select: { slug: true } }),
    prisma.user.findMany({
      where: { NOT: { id: { startsWith: ID } }, phone: { not: null } },
      select: { phone: true },
    }),
  ]);
  return {
    names: new Set(shops.map((s) => s.name.toLowerCase())),
    slugs: new Set([...shops.map((s) => s.slug), ...orgs.map((o) => o.slug)]),
    phones: new Set(users.map((u) => u.phone!)),
  };
}

/* ------------------------------------------------------------------ */
/* Musique : vrais morceaux sous licence libre (usage commercial)      */
/* ------------------------------------------------------------------ */

/**
 * scripts/seedshop-music.json : morceaux Jamendo trouvés via Openverse, licences
 * CC BY / CC BY-SA uniquement (pas de NC/ND : Kuetu Shop est commercial). Le crédit
 * (artiste · licence) est affiché dans le champ « artiste » du son.
 */
type MusicTrack = {
  key: string;
  title: string;
  artist: string;
  mood: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  downloadUrl: string;
  durationSec: number;
};
const MUSIC: MusicTrack[] = JSON.parse(
  readFileSync(path.join(__dirname, "seedshop-music.json"), "utf8"),
);
const CLIP_SECONDS = 60;
const musicFile = (t: MusicTrack) => `music-${t.key}.mp3`;
const musicId = (t: MusicTrack) => `${ID}music_${t.key.replace(/-/g, "_")}`.slice(0, 80);
/** Début de l'extrait : on saute l'intro (20 % du morceau, 30 s max). */
const clipStart = (t: MusicTrack) =>
  Math.max(0, Math.min(30, Math.floor(t.durationSec * 0.2), t.durationSec - CLIP_SECONDS));

/** Ambiances préférées par type d'article (1er = le plus utilisé). */
const MOODS_BY_KIND: Record<CatalogKind, string[]> = {
  femme: ["afro", "afrobeat", "zouk", "rumba"],
  soiree: ["lounge", "afro", "rumba", "dance"],
  bureau: ["lounge", "latin pop", "afro"],
  casual: ["dancehall", "afrobeat", "afro house", "dance"],
  enfant: ["afro", "zouk", "latin pop"],
  sac: ["lounge", "dance", "afro"],
  nuit: ["lounge", "zouk", "afro"],
  meuble: ["lounge", "afro house", "dance"],
};

/**
 * Popularité : dans chaque ambiance, le 1er morceau du manifeste est le tube,
 * les suivants le sont de moins en moins → /api/soundtracks/popular a un vrai
 * classement (« populaires ») au lieu d'une répartition plate.
 */
function chooseTrack(kind: CatalogKind, r: R): string | null {
  const moods = MOODS_BY_KIND[kind] ?? ["afro"];
  const candidates = MUSIC.flatMap((t) => {
    const moodRank = moods.indexOf(t.mood);
    if (moodRank < 0) return [];
    const rankInMood = MUSIC.filter((x) => x.mood === t.mood).indexOf(t);
    return [{ t, w: (1 / (1 + moodRank)) * (1 / (1 + rankInMood) ** 1.3) }];
  });
  if (!candidates.length) return null;
  return musicId(weighted(r, candidates, (c) => c.w).t);
}

async function download(url: string, attempts = 3): Promise<Buffer> {
  let last: unknown;
  for (let a = 1; a <= attempts; a += 1) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "shipshop-seed" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      last = (error as Error & { cause?: unknown }).cause ?? error;
      await new Promise((ok) => setTimeout(ok, 1500 * a));
    }
  }
  throw new Error(`téléchargement impossible : ${last instanceof Error ? last.message : String(last)}`);
}

/** Télécharge chaque morceau et garde un extrait de 60 s normalisé (MP3 128 k). */
async function prepareMusic() {
  const missing = MUSIC.filter((t) => !existsSync(path.join(MEDIA_DIR, musicFile(t))));
  console.log(`Musique : ${MUSIC.length} morceaux, ${missing.length} à télécharger.`);
  if (DRY || NO_MEDIA || !missing.length) return;
  const tmp = await mkdtemp(path.join(tmpdir(), "seedshop-music-"));
  try {
    for (const t of missing) {
      const src = path.join(tmp, `${t.key}.mp3`);
      try {
        await writeFile(src, await download(t.downloadUrl));
        const fadeOut = CLIP_SECONDS - 2;
        await run("ffmpeg", [
          "-v", "error", "-y",
          "-ss", String(clipStart(t)), "-t", String(CLIP_SECONDS), "-i", src,
          "-vn", "-map_metadata", "-1",
          "-af", `afade=t=in:d=1.5,afade=t=out:st=${fadeOut}:d=2,loudnorm=I=-14:TP=-1.5:LRA=11`,
          "-ac", "2", "-ar", "44100", "-b:a", "128k",
          path.join(MEDIA_DIR, musicFile(t)),
        ]);
        console.log(`  ✓ ${t.artist} — ${t.title}`);
      } catch (error) {
        console.warn(`  ⚠ ${t.artist} — ${t.title} : ${(error as Error).message}`);
      }
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Catalogue plateforme : un son par morceau présent sur disque. Récent = ajouté ces derniers jours. */
async function seedMusic(now: Date) {
  const prisma = db();
  let count = 0;
  for (const [k, t] of MUSIC.entries()) {
    if (!existsSync(path.join(MEDIA_DIR, musicFile(t)))) continue;
    const durationMs = Math.min(CLIP_SECONDS, t.durationSec - clipStart(t)) * 1000;
    // Les 6 derniers du manifeste sont les « nouveautés » (< 5 jours), les autres plus anciens.
    const ageDays = k >= MUSIC.length - 6 ? MUSIC.length - k : 20 + k * 7;
    const data = {
      title: t.title,
      artist: `${t.artist} · ${t.license}`,
      mood: t.mood,
      durationMs,
      audioUrl: publicUrl(musicFile(t)),
      isActive: true,
      userId: null,
    };
    await prisma.soundtrack.upsert({
      where: { id: musicId(t) },
      create: { id: musicId(t), ...data, createdAt: new Date(now.getTime() - ageDays * 86_400_000) },
      update: data,
    });
    count += 1;
  }
  if (count < MUSIC.length) {
    console.warn(`  ⚠ ${MUSIC.length - count} morceau(x) absent(s) de ${MEDIA_DIR} : non assignés.`);
  }
  return count;
}

/* ------------------------------------------------------------------ */
/* Nettoyage complet (prod) : TRUNCATE de tout ce qui est lié aux boutiques */
/* ------------------------------------------------------------------ */

const WIPE_ROOTS = ["shop", "event", "brand_campaign"];

/** Tables atteintes par TRUNCATE … CASCADE (clés étrangères, récursif). */
async function wipeClosure(): Promise<string[]> {
  const rowsFound = await db().$queryRawUnsafe<{ t: string }[]>(`
    with recursive refs as (
      select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
      from pg_constraint c where c.contype = 'f'
    ), closure(t) as (
      select unnest(array[${WIPE_ROOTS.map((t) => `'${t}'`).join(",")}])
      union
      select r.child from refs r join closure on r.parent = closure.t
    )
    select t from closure order by t`);
  return rowsFound.map((x) => x.t);
}

async function wipeAll() {
  const prisma = db();
  if (process.env.SEEDSHOP_WIPE_CONFIRM !== "TRUNCATE") {
    throw new Error(
      "--wipe-all vide TOUTES les boutiques (vraies comprises). Relancer avec SEEDSHOP_WIPE_CONFIRM=TRUNCATE.",
    );
  }
  const tables = await wipeClosure();
  const counts = await Promise.all(
    tables.map(async (t) => {
      const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`select count(*)::bigint as n from ${t}`);
      return `${t}=${n}`;
    }),
  );
  console.log(`Nettoyage complet : ${tables.length} tables → ${counts.join(", ")}`);

  // Sauvegarde obligatoire avant destruction (sauf SEEDSHOP_SKIP_BACKUP=1).
  if (process.env.SEEDSHOP_SKIP_BACKUP !== "1") {
    const dir = path.resolve(process.env.SEEDSHOP_BACKUP_DIR || "backups");
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `before-wipe-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
    const url = new URL(process.env.DATABASE_URL!);
    url.search = ""; // pg_dump refuse ?schema=public
    try {
      await run("pg_dump", ["--format=custom", `--file=${file}`, url.toString()], { maxBuffer: 1 << 26 });
    } catch (error) {
      throw new Error(
        `Sauvegarde pg_dump impossible (${(error as Error).message}). Rien n'a été supprimé. ` +
          "Installer pg_dump, ou faire la sauvegarde soi-même puis relancer avec SEEDSHOP_SKIP_BACKUP=1.",
      );
    }
    console.log(`  sauvegarde : ${file} (${Math.round((await stat(file)).size / 1024)} Ko)`);
  }

  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${WIPE_ROOTS.join(", ")} RESTART IDENTITY CASCADE`);
  // Comptes / organisations du seed (les vrais comptes et organisations sont gardés).
  await prisma.organization.deleteMany({ where: { id: { startsWith: ID } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: ID } } });
  console.log("  boutiques, articles, commandes, billets, pubs… vidés.");
}

/* ------------------------------------------------------------------ */
/* Événements + billets, pubs (stories, campagnes, boosts)             */
/* ------------------------------------------------------------------ */

const ORGANIZER_ID = (key: string) => `${ID}user_evt_${slugify(key).replace(/-/g, "_")}`;
const TICKET_FEE_BPS = 1000;

function ticketCode(id: string) {
  // Déterministe (relancer ne crée pas de doublon), 8 caractères hexa comme mintTicketCode.
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `S${h.toString(16).toUpperCase().padStart(8, "0").slice(0, 7)}`;
}

function eventPlan(now: Date, buyers: string[]) {
  return SEED_EVENTS.map((e, ei) => {
    const r = rng(9973 * (ei + 1));
    const id = `${ID}event_${slugify(e.key).replace(/-/g, "_")}`;
    const day = new Date(now);
    day.setUTCDate(day.getUTCDate() + e.inDays);
    // Kinshasa / Lubumbashi = UTC+1 / UTC+2 : on reste simple en UTC+1.
    const startsAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), e.startHour - 1));
    const endsAt = new Date(startsAt.getTime() + e.durationHours * 3_600_000);
    const unit = 100; // centimes de la devise (USD comme CDF), cf. formatMoney
    const types = e.types.map(([name, description, price, quota], ti) => ({
      id: `${id}_type_${ti + 1}`,
      eventId: id,
      name,
      description,
      priceCents: price * unit,
      quota,
      sortOrder: ti,
    }));
    const tickets: Prisma.TicketCreateManyInput[] = [];
    for (let k = 0; k < e.sold && buyers.length; k += 1) {
      // Les tarifs bas se vendent plus.
      const type = weighted(r, types, (t) => 1 / (1 + t.priceCents / types[0]!.priceCents));
      const ticketId = `${id}_ticket_${String(k + 1).padStart(4, "0")}`;
      const fee = Math.floor((type.priceCents * TICKET_FEE_BPS) / 10_000);
      const hmac = signTicketHmac(ticketId);
      const boughtAt = new Date(
        Math.min(now.getTime(), startsAt.getTime()) - Math.floor(r() * 20 * 86_400_000),
      );
      tickets.push({
        id: ticketId,
        eventId: id,
        typeId: type.id,
        buyerUserId: pick(r, buyers),
        status: e.status === "ENDED" && r() < 0.85 ? "CHECKED_IN" : "PAID",
        currency: e.currency,
        purchaseCents: type.priceCents,
        platformFeeCents: fee,
        organizerCents: type.priceCents - fee,
        qrPayload: buildTicketQrPayload(ticketId, hmac),
        qrHmac: hmac,
        code: ticketCode(ticketId),
        checkedInAt: e.status === "ENDED" ? new Date(startsAt.getTime() + Math.floor(r() * 2 * 3_600_000)) : null,
        createdAt: boughtAt,
      });
    }
    // Pas de « CHECKED_IN » sans date.
    for (const t of tickets) if (t.status !== "CHECKED_IN") t.checkedInAt = null;
    const organizer: Prisma.UserCreateManyInput = {
      id: ORGANIZER_ID(e.organizerName),
      name: e.organizerName,
      email: `evt-${slugify(e.organizerName)}@${EMAIL_DOMAIN}`,
      emailVerified: true,
    };
    const event: Prisma.EventCreateManyInput = {
      id,
      title: e.title,
      description: e.description,
      imageUrl: null, // affiche par défaut (eventPosterUrl)
      venue: e.venue,
      city: e.city,
      currency: e.currency,
      fxCdfPerUsd: 2800 + Math.round(r() * 10) * 10,
      fxKwPerUsd: 1,
      fxRateUpdatedAt: new Date(now.getTime() - 86_400_000),
      capacity: e.capacity,
      accessNote: e.accessNote || null,
      status: e.status,
      organizerKind: e.organizerKind,
      organizerName: e.organizerName,
      organizerUserId: organizer.id!,
      createdByUserId: organizer.id!,
      platformFeeMode: "PERCENT",
      platformFeeBps: TICKET_FEE_BPS,
      startsAt,
      endsAt,
      salesStartsAt: new Date(Math.min(now.getTime(), startsAt.getTime()) - 30 * 86_400_000),
      salesEndsAt: new Date(startsAt.getTime() + 3_600_000),
      accessStartsAt: new Date(startsAt.getTime() - 3_600_000),
      accessEndsAt: endsAt,
    };
    return { e, id, organizer, event, types, tickets };
  });
}

async function seedExtras(resolved: Resolved[], now: Date) {
  const prisma = db();
  const verified = resolved.filter((p) => p.verified);
  const buyers = resolved.map((p) => p.ids.user);

  // 1) Événements + types de billets + billets vendus.
  const events = eventPlan(now, buyers);
  const organizers = [...new Map(events.map((x) => [x.organizer.id, x.organizer])).values()];
  await prisma.user.createMany({ data: organizers, skipDuplicates: true });
  let ticketsCreated = 0;
  for (const x of events) {
    const { id: _e, ...eventData } = x.event;
    await prisma.event.upsert({ where: { id: x.id }, create: x.event, update: eventData });
    for (const t of x.types) {
      const { id: _t, eventId: _te, ...typeData } = t;
      await prisma.ticketType.upsert({ where: { id: t.id }, create: t, update: typeData });
    }
    const res = await prisma.ticket.createMany({ data: x.tickets, skipDuplicates: true });
    ticketsCreated += res.count;
    for (const t of x.types) {
      const sold = await prisma.ticket.count({ where: { typeId: t.id, status: { in: ["PAID", "CHECKED_IN"] } } });
      await prisma.ticketType.update({ where: { id: t.id }, data: { soldCount: sold } });
    }
  }

  // 2) Pubs : campagnes FEED des événements en vente (comme promoteEvent).
  const campaigns: Prisma.BrandCampaignCreateManyInput[] = events
    .filter((x) => x.e.status === "ON_SALE")
    .map((x, k) => ({
      id: `${ID}camp_event_${k + 1}`,
      title: `Billets · ${x.e.title}`.slice(0, 120),
      kind: "FEED",
      objective: "CONVERSION",
      status: "ACTIVE",
      budgetCents: (50 + k * 25) * 100,
      body: `${x.e.organizerName} · ${x.e.venue}, ${x.e.city}`.slice(0, 280),
      mediaUrl: eventPosterUrl(null, x.id),
      ctaUrl: `/events/${x.id}`,
      eventId: x.id,
      ownerUserId: x.organizer.id!,
      startsAt: new Date(now.getTime() - 2 * 86_400_000),
      endsAt: x.event.salesEndsAt as Date,
      impressions: 800 + k * 370,
      clicks: 40 + k * 21,
      conversions: x.tickets.length,
    }));

  // 3) Stories Découvrir : liées à des articles de boutiques vérifiées.
  const storyShops = verified.filter((p) => p.items.some((it) => !it.files.some(isVideo)));
  SEED_STORIES.forEach((story, k) => {
    const wantsVideo = story.title === "Nuits douces";
    const shopPlan = wantsVideo
      ? verified.find((p) => p.items.some((it) => it.files.some(isVideo))) ?? storyShops[k]!
      : storyShops[(k * 37) % storyShops.length]!;
    const itemIndex = Math.max(
      0,
      shopPlan.items.findIndex((it) => it.files.some(isVideo) === wantsVideo),
    );
    const item = shopPlan.items[itemIndex]!;
    campaigns.push({
      id: `${ID}camp_story_${k + 1}`,
      title: story.title,
      kind: "STORY",
      objective: "DISCOVERY",
      category: story.category,
      status: "ACTIVE",
      budgetCents: 50_00,
      body: story.body,
      mediaUrl: publicUrl(item.files[0]!),
      ctaUrl: story.category === "quote" ? "/discover" : `/shop/${shopPlan.slug}`,
      productId: `${ID}product_${shopPlan.n}_${itemIndex + 1}`,
      ownerUserId: shopPlan.ids.user,
      startsAt: new Date(now.getTime() - k * 3_600_000),
      endsAt: new Date(now.getTime() + 30 * 86_400_000),
      impressions: 1200 + k * 230,
      clicks: 60 + k * 17,
    });
  });
  for (const c of campaigns) {
    const { id: _c, ...data } = c;
    await prisma.brandCampaign.upsert({ where: { id: c.id! }, create: c, update: data });
  }

  // 4) Boosts (articles sponsorisés) : ~1 boutique vérifiée sur 6.
  const boosts: Prisma.ShopBoostCreateManyInput[] = verified
    .filter((_, k) => k % 6 === 0)
    .map((p, k) => {
      const r = rng(p.i * 4099);
      const days = pick(r, [7, 14, 30]);
      const startsAt = new Date(now.getTime() - Math.floor(r() * (days - 1)) * 86_400_000);
      const targeted = r() < 0.5;
      return {
        id: `${ID}boost_${p.n}`,
        shopId: p.ids.shop,
        productId: `${ID}product_${p.n}_1`,
        budgetCents: days * pick(r, [100, 200, 300]),
        currency: "USD",
        days,
        targetCity: targeted ? p.addr.city : null,
        targetCommune: targeted && r() < 0.4 ? p.addr.commune : null,
        startsAt,
        endsAt: new Date(startsAt.getTime() + days * 86_400_000),
        impressions: int(r, 300, 9000),
        clicks: int(r, 10, 400),
        source: "PAID",
        createdAt: startsAt,
      };
    });
  for (const b of boosts) {
    const { id: _b, shopId: _bs, productId: _bp, ...data } = b;
    await prisma.shopBoost.upsert({ where: { id: b.id! }, create: b, update: data });
  }

  // 5) Ventes simulées des top boutiques : commandes livrées et confirmées.
  //    Acheteurs = autres vendeurs seedshop (jamais le vendeur lui-même).
  const sales = topSales(resolved, now);
  let salesCreated = 0;
  for (let k = 0; k < sales.length; k += 500) {
    const res = await prisma.order.createMany({ data: sales.slice(k, k + 500), skipDuplicates: true });
    salesCreated += res.count;
  }
  console.log(
    `  top boutiques (5 étoiles) : ${resolved.filter((p) => p.top).length}, ` +
      `${sales.length} ventes simulées (${salesCreated} nouvelles).`,
  );

  const tickets = events.reduce((s, x) => s + x.tickets.length, 0);
  console.log(
    `  événements : ${events.length} (${events.filter((x) => x.e.status === "ON_SALE").length} en vente), ` +
      `${tickets} billets (${ticketsCreated} nouveaux) ; pubs : ` +
      `${campaigns.filter((c) => c.kind === "FEED").length} campagnes événement, ` +
      `${campaigns.filter((c) => c.kind === "STORY").length} stories, ${boosts.length} boosts.`,
  );
}

/** Commandes livrées (et confirmées) pour chaque top boutique. */
function topSales(resolved: Resolved[], now: Date): Prisma.OrderCreateManyInput[] {
  const buyers = resolved.map((p) => p.ids.user);
  const orders: Prisma.OrderCreateManyInput[] = [];
  for (const p of resolved.filter((x) => x.top)) {
    const r = rng(p.i * 50021);
    const count = int(r, TOP_MIN_SALES, TOP_MAX_SALES);
    for (let j = 1; j <= count; j++) {
      // Les premiers articles se vendent plus (best-sellers).
      const k = Math.min(p.items.length - 1, Math.floor(p.items.length * r() * r()));
      const item = p.items[k]!;
      const pr = rng(p.i * 1_000_003 + k * 97);
      const listCents = Math.round((item.min + pr() * (item.max - item.min)) * 2) * 50;
      let buyer = pick(r, buyers);
      if (buyer === p.ids.user) buyer = buyers[(buyers.indexOf(buyer) + 1) % buyers.length]!;
      const delivery = r() < 0.7;
      const shippingCents = delivery ? pick(r, [150, 200, 300, 500]) : 0;
      const paidAt = new Date(now.getTime() - int(r, 2, 120) * 86_400_000 - int(r, 0, 86_399) * 1000);
      const deliveredAt = new Date(paidAt.getTime() + int(r, 2, 48) * 3_600_000);
      orders.push({
        id: `${ID}order_${p.n}_${String(j).padStart(3, "0")}`,
        buyerId: buyer,
        shopId: p.ids.shop,
        productId: `${ID}product_${p.n}_${k + 1}`,
        productCents: listCents,
        shippingCents,
        totalCents: listCents + shippingCents,
        amountCents: listCents + shippingCents,
        saleFeeCents: Math.round(listCents * 0.05),
        fulfillmentType: delivery ? "DELIVERY" : "PICKUP",
        deliveryCity: delivery ? p.addr.city : null,
        deliveryCommune: delivery ? p.addr.commune : null,
        status: delivery ? "DELIVERED" : "PICKED_UP",
        deliveryStage: delivery ? "DELIVERED" : null,
        paidAt,
        deliveredAt,
        escrowReleasedAt: deliveredAt,
        trackingEndedAt: deliveredAt,
        createdAt: paidAt,
      });
    }
  }
  return orders;
}

async function reset() {
  const prisma = db();
  // Billets (Restrict) → événements → organisateurs ; campagnes.
  const seedEvents = { eventId: { startsWith: ID } };
  await prisma.ticket.deleteMany({ where: seedEvents });
  await prisma.brandCampaign.deleteMany({ where: { id: { startsWith: ID } } });
  const events = await prisma.event.deleteMany({ where: { id: { startsWith: ID } } });
  console.log(`seedshop --reset : ${events.count} événements supprimés.`);
  // Shop → Product en cascade ; org → member/shop en cascade ; user → kyc en cascade.
  const shops = await prisma.shop.deleteMany({ where: { id: { startsWith: ID } } });
  const orgs = await prisma.organization.deleteMany({ where: { id: { startsWith: ID } } });
  const users = await prisma.user.deleteMany({ where: { id: { startsWith: ID } } });
  console.log(
    `seedshop --reset : ${shops.count} boutiques, ${orgs.count} organisations, ${users.count} vendeurs supprimés.`,
  );
}

async function seed() {
  await prepareMedia();
  await prepareMusic();
  if (MEDIA_ONLY) return;

  const plans = Array.from({ length: COUNT }, (_, k) => planShop(k + 1));
  const now = new Date();

  if (DRY) {
    const resolved = resolveUnique(plans, { names: new Set(), slugs: new Set(), phones: new Set() });
    const all = resolved.map((p) => rows(p, now));
    const products = all.flatMap((x) => x.products);
    const count = <T,>(list: T[], key: (t: T) => string) =>
      Object.fromEntries(
        Object.entries(
          list.reduce<Record<string, number>>((acc, t) => ((acc[key(t)] = (acc[key(t)] ?? 0) + 1), acc), {}),
        ).sort((a, b) => b[1] - a[1]),
      );
    console.log("--dry-run : rien n'est écrit.");
    console.log({
      boutiques: resolved.length,
      verifiees: resolved.filter((p) => p.verified).length,
      kyc: count(resolved, (p) => p.kyc.status),
      types: count(resolved, (p) => p.shopType),
      villes: count(resolved, (p) => p.addr.city),
      articles: products.length,
      minArticlesParBoutique: Math.min(...all.map((x) => x.products.length)),
      articlesVideo: products.filter((p) => (p.images as string[]).some(isVideo)).length,
      nomsUniques: new Set(resolved.map((p) => p.name)).size,
      slugsUniques: new Set(resolved.map((p) => p.slug)).size,
      telephonesUniques: new Set(resolved.map((p) => p.phone)).size,
    });
    const ev = eventPlan(now, resolved.map((p) => p.ids.user));
    console.log({
      evenements: ev.map((x) => `${x.e.status} ${x.e.city} — ${x.e.title} (${x.tickets.length} billets)`),
      boutiquesEnCdf: all.filter((x) => x.shop.currency === "CDF").length,
    });
    const sample = all[0]!;
    console.log(JSON.stringify({ shop: sample.shop, user: sample.user, kyc: sample.kyc, product: sample.products[0] }, null, 2));
    return;
  }

  const prisma = db();
  const resolved = resolveUnique(plans, await takenValues());
  const tracks = await seedMusic(new Date());
  console.log(`seedshop : ${COUNT} boutiques (lots de ${BATCH}), ${tracks} musiques au catalogue…`);

  let created = 0;
  let updated = 0;
  let productsCreated = 0;
  let productsUpdated = 0;
  let hidden = 0;
  for (let start = 0; start < resolved.length; start += BATCH) {
    const chunk = resolved.slice(start, start + BATCH).map((p) => rows(p, now));
    const res = await prisma.$transaction(
      async (tx) => {
        const shopIds = chunk.map((x) => x.shop.id!);
        const before = await tx.shop.count({ where: { id: { in: shopIds } } });
        const productIds = chunk.flatMap((x) => x.products.map((p) => p.id!));
        const productsBefore = await tx.product.count({ where: { id: { in: productIds } } });

        await tx.user.createMany({ data: chunk.map((x) => x.user), skipDuplicates: true });
        await tx.organization.createMany({ data: chunk.map((x) => x.org), skipDuplicates: true });
        await tx.member.createMany({ data: chunk.map((x) => x.member), skipDuplicates: true });
        await tx.sellerKyc.createMany({ data: chunk.map((x) => x.kyc), skipDuplicates: true });
        await tx.shop.createMany({ data: chunk.map((x) => x.shop), skipDuplicates: true });
        await tx.product.createMany({ data: chunk.flatMap((x) => x.products), skipDuplicates: true });

        // Mise à jour des lignes seedshop déjà présentes (anciens runs).
        for (const x of chunk) {
          const { id: _u, ...user } = x.user;
          await tx.user.update({ where: { id: x.user.id! }, data: user });
          const { id: _o, ...org } = x.org;
          await tx.organization.update({ where: { id: x.org.id! }, data: org });
          const { id: _k, userId: _ku, ...kyc } = x.kyc;
          await tx.sellerKyc.update({ where: { userId: x.kyc.userId }, data: kyc });
          const { id: _s, organizationId: _so, ...shop } = x.shop;
          await tx.shop.update({ where: { id: x.shop.id! }, data: shop });
          for (const p of x.products) {
            const { id: _p, shopId: _ps, createdAt: _pc, ...product } = p;
            await tx.product.update({ where: { id: p.id! }, data: product });
          }
        }
        // Articles seedshop en trop (ancien seed à 1–2 articles ou pool réduit).
        const extra = await tx.product.updateMany({
          where: {
            shopId: { in: shopIds },
            id: { startsWith: ID, notIn: productIds },
            status: { not: "HIDDEN" },
          },
          data: { status: "HIDDEN" },
        });
        return {
          created: shopIds.length - before,
          updated: before,
          productsCreated: productIds.length - productsBefore,
          productsUpdated: productsBefore,
          hidden: extra.count,
        };
      },
      { timeout: 120_000, maxWait: 20_000 },
    );
    created += res.created;
    updated += res.updated;
    productsCreated += res.productsCreated;
    productsUpdated += res.productsUpdated;
    hidden += res.hidden;
    console.log(
      `  ${Math.min(start + BATCH, resolved.length)}/${resolved.length} (+${res.created} boutiques, ${res.updated} mises à jour, +${res.productsCreated} articles)`,
    );
  }

  await seedExtras(resolved, now);

  const [total, verified] = await Promise.all([
    prisma.shop.count({ where: { id: { startsWith: ID } } }),
    prisma.sellerKyc.count({ where: { id: { startsWith: ID }, status: "APPROVED" } }),
  ]);
  console.log(
    `seedshop terminé : ${created} boutiques créées, ${updated} mises à jour ; ` +
      `${productsCreated} articles créés, ${productsUpdated} mis à jour, ${hidden} masqués. ` +
      `${total} boutiques seedshop en base dont ${verified} vérifiées.`,
  );
}

const main = args.has("--reset")
  ? reset
  : WIPE_ALL
    ? async () => {
        if (!DRY) await wipeAll();
        await seed();
      }
    : seed;
main()
  .catch((error) => {
    console.error("seedshop a échoué :", error);
    process.exitCode = 1;
  })
  .finally(() => prismaClient?.$disconnect());
