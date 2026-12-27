/**
 * Changer le code PIN et les coordonnées en moins de 48 h, c'est ce que ferait
 * un voleur de compte : la deuxième demande attend un admin, et ce qui était en
 * place reste valable. Rangé dans `verification`, comme les autres demandes en
 * cours d'un compte. Créer son premier PIN n'est pas un changement.
 */
import { hasRealEmail } from "@/lib/email-claim";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import type { Contacts } from "@/lib/security/contact-rules";

export type ReviewKind = "pin" | "contact";
/**
 * `activeAt` : pas avant cette date, même validé plus tôt (PIN oublié).
 * `previous` : coordonnées d'avant, pour que l'admin joigne le vrai titulaire.
 */
export type PinReview = { hash: string; activeAt: string; previous: Contacts | null };
/** Champ absent : pas modifié par la demande. */
export type ContactReview = { email?: string; phone?: string | null; emailVerified?: boolean };
type Values = { pin: PinReview; contact: ContactReview };

const WINDOW_MS = 48 * 3_600_000;
/** Sans décision, la demande tombe : rien n'a changé sur le compte. */
const KEEP_MS = 30 * 24 * 3_600_000;
const PREFIX = "account-review:";
const reviewId = (kind: ReviewKind, userId: string) => `${PREFIX}${kind}:${userId}`;
const recentId = (kind: ReviewKind, userId: string) => `recent-change:${kind}:${userId}`;

async function put(identifier: string, value: string, ms: number) {
  const expiresAt = new Date(Date.now() + ms);
  await withDbRetry(() =>
    prisma.$transaction([
      prisma.verification.deleteMany({ where: { identifier } }),
      prisma.verification.create({ data: { identifier, value, expiresAt } }),
    ]),
  );
  return expiresAt;
}

/** Coordonnées d'avant le premier changement des dernières 48 h. */
export async function previousContacts(userId: string) {
  const row = await withDbRetry(() =>
    prisma.verification.findFirst({
      where: { identifier: recentId("contact", userId), expiresAt: { gt: new Date() } },
      select: { value: true },
    }),
  );
  return row ? (JSON.parse(row.value) as Contacts) : null;
}

/**
 * À appeler pour chaque demande, une fois le titulaire reconnu (`current` : ses
 * coordonnées, si ce sont elles qui changent). Vrai : un admin doit la valider.
 * La trace est écrite avant de lire l'autre, sinon deux demandes envoyées
 * ensemble passeraient toutes les deux.
 */
export async function needsReview(userId: string, kind: ReviewKind, current: Contacts = {}) {
  const trace = kind === "contact" ? ((await previousContacts(userId)) ?? current) : {};
  await put(recentId(kind, userId), JSON.stringify(trace), WINDOW_MS);
  const now = new Date();
  const other = kind === "pin" ? "contact" : "pin";
  const [recent, waitingPin] = await withDbRetry(() =>
    Promise.all([
      prisma.verification.count({ where: { identifier: recentId(other, userId), expiresAt: { gt: now } } }),
      other === "pin" ? prisma.financialPin.count({ where: { userId, pendingAt: { gt: now } } }) : 0,
    ]),
  );
  return recent + waitingPin > 0;
}

/** Remplace une demande du même type ; rend la date où elle tombe sans décision. */
export function openReview<K extends ReviewKind>(userId: string, kind: K, value: Values[K]) {
  return put(reviewId(kind, userId), JSON.stringify(value), KEEP_MS);
}

export async function findReview<K extends ReviewKind>(userId: string, kind: K) {
  const row = await withDbRetry(() =>
    prisma.verification.findFirst({
      where: { identifier: reviewId(kind, userId), expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { value: true },
    }),
  );
  return row ? (JSON.parse(row.value) as Values[K]) : null;
}

/** Vrai s'il y avait une demande à retirer. */
export async function closeReview(userId: string, kind: ReviewKind) {
  const done = await prisma.verification.deleteMany({ where: { identifier: reviewId(kind, userId) } });
  return done.count > 0;
}

type Row = { id: string; identifier: string; value: string; createdAt: Date };
export type OpenReview = { id: string; userId: string; requestedAt: Date } & (
  | { kind: "pin"; value: PinReview }
  | { kind: "contact"; value: ContactReview }
);

function read(row: Row) {
  const [kind, userId] = row.identifier.slice(PREFIX.length).split(":");
  return { id: row.id, kind, userId, value: JSON.parse(row.value), requestedAt: row.createdAt } as OpenReview;
}

/** Ce qu'un admin peut appeler ou écrire : ni adresse fictive, ni numéro provisoire. */
const shown = ({ email, phone }: Contacts) => ({
  email: hasRealEmail(email) ? email! : null,
  phone: reachablePhone(phone),
});

const open = () => ({ identifier: { startsWith: PREFIX }, expiresAt: { gt: new Date() } });

export async function reviewById(id: string) {
  const row = await withDbRetry(() => prisma.verification.findFirst({ where: { id, ...open() } }));
  return row ? read(row) : null;
}

/** Demandes à traiter, la plus ancienne d'abord. Sans l'empreinte du PIN. */
export async function listReviews() {
  const rows = await withDbRetry(() =>
    prisma.verification.findMany({ where: open(), orderBy: { createdAt: "asc" }, take: 100 }),
  );
  const reviews = rows.map(read);
  const users = await withDbRetry(() =>
    prisma.user.findMany({
      where: { id: { in: reviews.map((review) => review.userId) } },
      select: { id: true, name: true, email: true, phone: true, createdAt: true },
    }),
  );
  return reviews.flatMap((review) => {
    const user = users.find((item) => item.id === review.userId);
    if (!user) return [];
    const current = shown(user);
    const base = {
      id: review.id,
      kind: review.kind,
      userId: user.id,
      name: user.name,
      accountSince: user.createdAt,
      requestedAt: review.requestedAt,
    };
    return review.kind === "contact"
      ? [{ ...base, before: current, after: shown({ ...user, ...review.value }) }]
      : [{ ...base, before: shown(review.value.previous ?? {}), after: current }];
  });
}
