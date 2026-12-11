/**
 * seed-events — billetterie et challenges, comme sur la base locale :
 *   - 12 événements (scripts/seedshop-data.ts → SEED_EVENTS) avec leurs types
 *     de billets, organisateurs et campagnes FEED pour ceux en vente ;
 *   - billets vendus (QR signé avec le secret du serveur où le script tourne),
 *     achetés par les comptes seedshop déjà présents (aucun vrai compte) ;
 *   - 4 challenges (Mode, Musique, Maison, Tech), dont 2 liés à un événement.
 *
 * Mêmes identifiants que `pnpm seedshop` (préfixe `seedshop_`) et que
 * scripts/seed-test-challenges.ts (préfixe `testchallenge_`) : relancer met à
 * jour, ne duplique rien. Rien en dehors de ces préfixes n'est modifié.
 *
 * Sur le VPS, depuis le dossier de l'app (lit .env) :
 *   npx tsx scripts/seed-events.ts --dry-run   → affiche le plan, n'écrit rien
 *   npx tsx scripts/seed-events.ts             → crée / met à jour
 *   npx tsx scripts/seed-events.ts --no-sales  → sans billets vendus
 *   npx tsx scripts/seed-events.ts --remove    → retire tout ce que ce script a créé
 *
 * Les dates sont recalculées depuis aujourd'hui à chaque lancement (événements
 * dans 9 à 58 jours, un terminé, un brouillon ; challenges de 3 à 18 jours).
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { eventPosterUrl } from "../src/lib/tickets/posters";
import { buildTicketQrPayload, signTicketHmac } from "../src/lib/tickets/qr";
import { SEED_EVENTS } from "./seedshop-data";

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");
const NO_SALES = args.has("--no-sales");
const REMOVE = args.has("--remove");

const ID = "seedshop_";
const EMAIL_DOMAIN = "seedshop.test";
const TICKET_FEE_BPS = 1000;
const DAY = 86_400_000;

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL manquant (lancer depuis le dossier de l'app, avec son .env).");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

/* ------------------------------------------------------------------ */
/* Aléatoire déterministe : mêmes fonctions que scripts/seedshop.ts     */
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
function weighted<T>(r: R, items: readonly T[], weight: (t: T) => number): T {
  const total = items.reduce((s, t) => s + weight(t), 0);
  let x = r() * total;
  for (const t of items) {
    x -= weight(t);
    if (x < 0) return t;
  }
  return items[items.length - 1]!;
}
function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " et ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const EVENT_ID = (key: string) => `${ID}event_${slugify(key).replace(/-/g, "_")}`;
const ORGANIZER_ID = (name: string) => `${ID}user_evt_${slugify(name).replace(/-/g, "_")}`;

function ticketCode(id: string) {
  // Déterministe (relancer ne crée pas de doublon), comme seedshop.
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `S${h.toString(16).toUpperCase().padStart(8, "0").slice(0, 7)}`;
}

/* ------------------------------------------------------------------ */
/* Événements (même calcul que eventPlan dans seedshop.ts)             */
/* ------------------------------------------------------------------ */

function eventPlan(now: Date, buyers: string[]) {
  return SEED_EVENTS.map((e, ei) => {
    const r = rng(9973 * (ei + 1));
    const id = EVENT_ID(e.key);
    const day = new Date(now);
    day.setUTCDate(day.getUTCDate() + e.inDays);
    // Heure locale de Kinshasa (UTC+1).
    const startsAt = new Date(
      Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), e.startHour - 1),
    );
    const endsAt = new Date(startsAt.getTime() + e.durationHours * 3_600_000);
    const unit = 100; // centimes de la devise (USD comme CDF)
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
        Math.min(now.getTime(), startsAt.getTime()) - Math.floor(r() * 20 * DAY),
      );
      const checkedIn = e.status === "ENDED" && r() < 0.85;
      tickets.push({
        id: ticketId,
        eventId: id,
        typeId: type.id,
        buyerUserId: pick(r, buyers),
        status: checkedIn ? "CHECKED_IN" : "PAID",
        currency: e.currency,
        purchaseCents: type.priceCents,
        platformFeeCents: fee,
        organizerCents: type.priceCents - fee,
        qrPayload: buildTicketQrPayload(ticketId, hmac),
        qrHmac: hmac,
        code: ticketCode(ticketId),
        checkedInAt: checkedIn
          ? new Date(startsAt.getTime() + Math.floor(r() * 2 * 3_600_000))
          : null,
        createdAt: boughtAt,
      });
    }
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
      fxRateUpdatedAt: new Date(now.getTime() - DAY),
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
      salesStartsAt: new Date(Math.min(now.getTime(), startsAt.getTime()) - 30 * DAY),
      salesEndsAt: new Date(startsAt.getTime() + 3_600_000),
      accessStartsAt: new Date(startsAt.getTime() - 3_600_000),
      accessEndsAt: endsAt,
    };
    return { e, id, organizer, event, types, tickets };
  });
}

/* ------------------------------------------------------------------ */
/* Challenges (mêmes que scripts/seed-test-challenges.ts)              */
/* ------------------------------------------------------------------ */

const CHALLENGES = [
  {
    id: "testchallenge_wax_night",
    title: "Ton plus beau look Wax",
    body: "Compose une tenue wax pour la Kin Fashion Night et partage-la. Les 3 plus beaux looks gagnent 2 billets.",
    category: "Mode",
    eventKey: "kin-fashion-night",
    days: 10,
  },
  {
    id: "testchallenge_rumba",
    title: "Rumba challenge",
    body: "Danse sur ta rumba préférée et tente de gagner ta place pour le concert au bord du fleuve.",
    category: "Musique",
    eventKey: "rumba-live-gombe",
    days: 18,
  },
  {
    id: "testchallenge_deco",
    title: "Salon cosy à moins de 50 $",
    body: "Assemble 3 articles Maison pour un salon chaleureux et montre le résultat.",
    category: "Maison",
    eventKey: null,
    days: 5,
  },
  {
    id: "testchallenge_tech",
    title: "Setup tech malin",
    body: "Trouve le meilleur accessoire tech à moins de 20 $ et dis-nous pourquoi.",
    category: "Tech",
    eventKey: null,
    days: 3,
  },
] as const;

/* ------------------------------------------------------------------ */

function dbHost() {
  try {
    const url = new URL(process.env.DATABASE_URL!);
    return `${url.hostname}:${url.port || 5432}${url.pathname}`;
  } catch {
    return "(DATABASE_URL illisible)";
  }
}

/** Acheteurs fictifs : comptes seedshop des boutiques (jamais de vrais comptes). */
async function seedBuyers() {
  const rows = await prisma.user.findMany({
    where: {
      id: { startsWith: `${ID}user_` },
      NOT: { id: { startsWith: `${ID}user_evt_` } },
    },
    select: { id: true },
    orderBy: { id: "asc" },
    take: 500,
  });
  return rows.map((row) => row.id);
}

async function seed() {
  const now = new Date();
  const buyers = NO_SALES ? [] : await seedBuyers();
  const events = eventPlan(now, buyers);
  const organizers = [...new Map(events.map((x) => [x.organizer.id, x.organizer])).values()];

  console.log(`Base : ${dbHost()}${DRY ? "  (--dry-run : rien n'est écrit)" : ""}`);
  if (!NO_SALES && !buyers.length) {
    console.warn(
      "  ⚠ Aucun compte seedshop dans cette base : événements créés sans billets vendus " +
        "(lancer `pnpm seedshop` d'abord pour avoir des ventes).",
    );
  }
  for (const x of events) {
    console.log(
      `  ${x.e.status.padEnd(7)} ${new Date(x.event.startsAt).toISOString().slice(0, 10)}  ${x.e.title}` +
        ` (${x.e.city}, ${x.types.length} tarifs, ${x.tickets.length} billets)`,
    );
  }
  if (DRY) {
    for (const c of CHALLENGES) {
      console.log(`  challenge ${c.title} (${c.category})${c.eventKey ? ` → ${EVENT_ID(c.eventKey)}` : ""}`);
    }
    return;
  }

  // 1) Organisateurs, événements, tarifs, billets vendus.
  await prisma.user.createMany({ data: organizers, skipDuplicates: true });
  let ticketsCreated = 0;
  for (const x of events) {
    const { id: _e, ...eventData } = x.event;
    await prisma.event.upsert({ where: { id: x.id }, create: x.event, update: eventData });
    for (const t of x.types) {
      const { id: _t, eventId: _te, ...typeData } = t;
      await prisma.ticketType.upsert({ where: { id: t.id }, create: t, update: typeData });
    }
    if (x.tickets.length) {
      const res = await prisma.ticket.createMany({ data: x.tickets, skipDuplicates: true });
      ticketsCreated += res.count;
    }
    for (const t of x.types) {
      const sold = await prisma.ticket.count({
        where: { typeId: t.id, status: { in: ["PAID", "CHECKED_IN"] } },
      });
      await prisma.ticketType.update({ where: { id: t.id }, data: { soldCount: sold } });
    }
  }

  // 2) Pubs FEED des événements en vente (comme promoteEvent).
  const onSale = events.filter((x) => x.e.status === "ON_SALE");
  for (const [k, x] of onSale.entries()) {
    const campaign: Prisma.BrandCampaignCreateManyInput = {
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
      startsAt: new Date(now.getTime() - 2 * DAY),
      endsAt: x.event.salesEndsAt as Date,
      impressions: 800 + k * 370,
      clicks: 40 + k * 21,
      conversions: x.tickets.length,
    };
    const { id: _c, ...data } = campaign;
    await prisma.brandCampaign.upsert({ where: { id: campaign.id! }, create: campaign, update: data });
  }

  // 3) Challenges (2 liés à un événement en vente).
  for (const c of CHALLENGES) {
    const eventId = c.eventKey ? EVENT_ID(c.eventKey) : null;
    const data = {
      title: c.title,
      body: c.body,
      category: c.category,
      startsAt: new Date(now.getTime() - 3_600_000),
      endsAt: new Date(now.getTime() + c.days * DAY),
      programmed: true,
      productFocus: "none",
      eventId,
    };
    await prisma.dailyChallenge.upsert({
      where: { id: c.id },
      create: { id: c.id, ...data },
      update: data,
    });
  }

  const [eventCount, ticketCount] = await Promise.all([
    prisma.event.count({ where: { id: { startsWith: `${ID}event_` } } }),
    prisma.ticket.count({ where: { eventId: { startsWith: `${ID}event_` } } }),
  ]);
  console.log(
    `Terminé : ${eventCount} événements, ${ticketCount} billets (+${ticketsCreated} ce lancement), ` +
      `${onSale.length} campagnes, ${CHALLENGES.length} challenges.`,
  );
}

async function remove() {
  const eventIds = SEED_EVENTS.map((e) => EVENT_ID(e.key));
  console.log(`Base : ${dbHost()}${DRY ? "  (--dry-run : rien n'est supprimé)" : ""}`);

  // Un vrai compte a acheté un billet : on ne touche pas à cet événement.
  const realTickets = await prisma.ticket.groupBy({
    by: ["eventId"],
    where: { eventId: { in: eventIds }, NOT: { buyerUserId: { startsWith: ID } } },
    _count: { _all: true },
  });
  const keep = new Set(realTickets.map((row) => row.eventId));
  for (const row of realTickets) {
    console.warn(`  ⚠ gardé : ${row.eventId} (${row._count._all} billet(s) de vrais comptes)`);
  }
  const ids = eventIds.filter((id) => !keep.has(id));
  if (DRY) {
    console.log(`  supprimerait ${CHALLENGES.length} challenges et ${ids.length} événements.`);
    return;
  }

  const challenges = await prisma.dailyChallenge.deleteMany({
    where: { id: { in: CHALLENGES.map((c) => c.id) } },
  });
  const campaigns = await prisma.brandCampaign.deleteMany({
    where: { id: { startsWith: `${ID}camp_event_` }, eventId: { in: ids } },
  });
  const tickets = await prisma.ticket.deleteMany({ where: { eventId: { in: ids } } });
  // Les tarifs partent avec l'événement (cascade).
  const events = await prisma.event.deleteMany({ where: { id: { in: ids } } });
  // Organisateurs fictifs qui n'ont plus aucun événement.
  const organizers = await prisma.user.deleteMany({
    where: {
      id: { startsWith: `${ID}user_evt_` },
      eventsOrganized: { none: {} },
      eventsCreated: { none: {} },
    },
  });
  console.log(
    `Supprimés : ${challenges.count} challenges, ${campaigns.count} campagnes, ` +
      `${tickets.count} billets, ${events.count} événements, ${organizers.count} organisateurs.`,
  );
}

(REMOVE ? remove : seed)()
  .catch((error) => {
    console.error("seed-events a échoué :", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
