/**
 * Challenges de test (base LOCALE uniquement) : 4 challenges de catégories
 * différentes, dont 2 liés à des événements en vente.
 *
 *   npx tsx --env-file=.env scripts/seed-test-challenges.ts
 *   npx tsx --env-file=.env scripts/seed-test-challenges.ts --remove
 */
import { prisma } from "../src/lib/prisma";

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("Refusé : DATABASE_URL n'est pas une base locale.");
  process.exit(1);
}

const DAY = 86_400_000;
const now = Date.now();

const CHALLENGES = [
  {
    id: "testchallenge_wax_night",
    title: "Ton plus beau look Wax",
    body: "Compose une tenue wax pour la Kin Fashion Night et partage-la. Les 3 plus beaux looks gagnent 2 billets.",
    category: "Mode",
    eventId: "seedshop_event_kin_fashion_night",
    days: 10,
  },
  {
    id: "testchallenge_rumba",
    title: "Rumba challenge",
    body: "Danse sur ta rumba préférée et tente de gagner ta place pour le concert au bord du fleuve.",
    category: "Musique",
    eventId: "seedshop_event_rumba_live_gombe",
    days: 18,
  },
  {
    id: "testchallenge_deco",
    title: "Salon cosy à moins de 50 $",
    body: "Assemble 3 articles Maison pour un salon chaleureux et montre le résultat.",
    category: "Maison",
    eventId: null,
    days: 5,
  },
  {
    id: "testchallenge_tech",
    title: "Setup tech malin",
    body: "Trouve le meilleur accessoire tech à moins de 20 $ et dis-nous pourquoi.",
    category: "Tech",
    eventId: null,
    days: 3,
  },
];

(async () => {
  if (process.argv.includes("--remove")) {
    const res = await prisma.dailyChallenge.deleteMany({
      where: { id: { in: CHALLENGES.map((c) => c.id) } },
    });
    console.log(`supprimés : ${res.count}`);
    process.exit(0);
  }
  for (const c of CHALLENGES) {
    const event = c.eventId
      ? await prisma.event.findUnique({ where: { id: c.eventId }, select: { id: true } })
      : null;
    const data = {
      title: c.title,
      body: c.body,
      category: c.category,
      startsAt: new Date(now - 3_600_000),
      endsAt: new Date(now + c.days * DAY),
      programmed: true,
      productFocus: "none",
      eventId: event?.id ?? null,
    };
    await prisma.dailyChallenge.upsert({
      where: { id: c.id },
      create: { id: c.id, ...data },
      update: data,
    });
    console.log(`${c.title} (${c.category})${event ? ` → événement ${event.id}` : ""}`);
  }
  process.exit(0);
})();
