/**
 * seed:partners — partenaires de livraison et livreurs pour les tests.
 *
 *   pnpm seed:partners                       → crée ce qui manque, affiche les accès
 *   pnpm seed:partners --dry-run             → montre le résultat, n'écrit rien
 *   pnpm seed:partners --reset               → remet les partenaires et livreurs de
 *                                              test dans leur état de départ (statut,
 *                                              partenaire, disponibilité, position)
 *   pnpm seed:partners --existing-passwords  → donne AUSSI le mot de passe de test aux
 *                                              comptes des livreurs qui n'ont pas été
 *                                              créés par ce seed
 *
 * Ajout seulement : aucune ligne n'est jamais supprimée, boutiques, commandes et
 * soldes ne sont pas touchés. Relançable autant de fois que nécessaire.
 *
 * Livreurs déjà en base :
 *   - sans partenaire → rattachés au partenaire actif le plus proche (à distance
 *     égale, celui qui a le moins de livreurs) ; un rattachement existant est gardé ;
 *   - sans compte → lié au compte qui a le même numéro, sinon un compte est créé ;
 *   - avec un compte → mot de passe gardé, sauf --existing-passwords. Un mot de
 *     passe enregistré est haché : il ne peut pas être affiché, seulement remplacé.
 *
 * Mot de passe : SEED_PARTNERS_PASSWORD, sinon `ShipTest2026!` en local.
 * Serveur public (VPS) : ce mot de passe est écrit dans le dépôt, donc refusé. Il
 * faut SEED_PARTNERS_CONFIRM=OUI et SEED_PARTNERS_PASSWORD (12 caractères ou plus).
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { partnerStatus } from "../src/lib/people/partner-status";
import { normalizeAccountPhone } from "../src/lib/phone";
import { haversineKm } from "../src/lib/shipping";
import { CURRENT_TERMS_VERSION, needsTermsAcceptance } from "../src/lib/terms";

const args = new Set(process.argv.slice(2));
const KNOWN_ARGS = new Set(["--dry-run", "--reset", "--existing-passwords"]);
const DRY = args.has("--dry-run");
const RESET = args.has("--reset");
const EXISTING_PASSWORDS = args.has("--existing-passwords");

const ID = "seedpartner_";
const DOMAIN = "livraison.test";
const LOCAL_PASSWORD = "ShipTest2026!";
const SYSTEM_ORG_SLUG = "chipshop";
/** Compte de démo historique : géré par ce seed même s'il existait avant. */
const DEMO_ACCOUNTS = new Set(["livreur@chipshop.cd"]);
/** Au-delà, un partenaire n'est plus « de la même ville » que le livreur. */
const SAME_CITY_KM = 100;

type Status = "active" | "suspended" | "ended";
type Person = { key: string; firstName: string; lastName: string; phone: string };
type SeedCourier = Person & {
  /** Commune de Kinshasa ; absent = ville sans zone de livraison. */
  commune?: string;
  address: string;
  state?: "paused" | "archived";
};
type SeedPartner = {
  key: string;
  legalName: string;
  status: Status;
  statusReason?: string;
  address: string;
  coverage: string;
  base: { lat: number; lng: number };
  owner: Person;
  manager?: Person;
  couriers: SeedCourier[];
};

const PARTNERS: SeedPartner[] = [
  {
    key: "mboka",
    legalName: "Mboka Express",
    status: "active",
    address: "Avenue du Port 14, Gombe, Kinshasa",
    coverage: "Kinshasa : Gombe, Lingwala, Barumbu, Kintambo",
    base: { lat: -4.305, lng: 15.311 },
    owner: { key: "mboka", firstName: "Sarah", lastName: "Ilunga", phone: "+243899001001" },
    manager: { key: "mboka.equipe", firstName: "Didier", lastName: "Mukendi", phone: "+243899001002" },
    couriers: [
      // Même numéro que prisma/seed.ts et que le compte livreur@chipshop.cd.
      { key: "jean", firstName: "Jean", lastName: "Livreur", phone: "+243820000001", commune: "Gombe", address: "Av. du Port, Gombe, Kinshasa" },
      { key: "aline", firstName: "Aline", lastName: "Kabeya", phone: "+243899002001", commune: "Lingwala", address: "Av. Kasa-Vubu 45, Lingwala, Kinshasa" },
      { key: "blaise", firstName: "Blaise", lastName: "Nzuzi", phone: "+243899002002", commune: "Kintambo", address: "Av. Bangala 8, Kintambo, Kinshasa" },
      { key: "chantal", firstName: "Chantal", lastName: "Mbuyi", phone: "+243899002003", commune: "Barumbu", address: "Av. Kabambare 112, Barumbu, Kinshasa", state: "paused" },
    ],
  },
  {
    key: "kinmoto",
    legalName: "Kin Moto Livraison",
    status: "active",
    address: "Boulevard Lumumba 210, Limete, Kinshasa",
    coverage: "Kinshasa : Limete, Matete, Lemba, Masina, Nsele",
    base: { lat: -4.36, lng: 15.34 },
    owner: { key: "kinmoto", firstName: "Patrick", lastName: "Tshibangu", phone: "+243899001003" },
    couriers: [
      { key: "grace", firstName: "Grace", lastName: "Moto", phone: "+243820000002", commune: "Limete", address: "Blvd Lumumba, Limete, Kinshasa" },
      { key: "patrick", firstName: "Patrick", lastName: "Express", phone: "+243820000003", commune: "Nsele", address: "Route de Nsele, Nsele, Kinshasa" },
      { key: "dorcas", firstName: "Dorcas", lastName: "Lukusa", phone: "+243899002004", commune: "Matete", address: "Quartier Maï-Ndombe, Matete, Kinshasa" },
      { key: "emery", firstName: "Emery", lastName: "Kalala", phone: "+243899002005", commune: "Masina", address: "Av. du Marché 31, Masina, Kinshasa" },
    ],
  },
  {
    key: "fleuve",
    legalName: "Fleuve Logistique",
    status: "active",
    address: "Route de Matadi 77, Ngaliema, Kinshasa",
    coverage: "Kinshasa : Ngaliema, Mont-Ngafula, Bandalungwa",
    base: { lat: -4.34, lng: 15.25 },
    owner: { key: "fleuve", firstName: "Nadine", lastName: "Mbala", phone: "+243899001004" },
    couriers: [
      { key: "fabrice", firstName: "Fabrice", lastName: "Mputu", phone: "+243899002006", commune: "Mont-Ngafula", address: "Route de Matadi, Mont-Ngafula, Kinshasa" },
      { key: "gloire", firstName: "Gloire", lastName: "Matondo", phone: "+243899002007", commune: "Ngaliema", address: "Av. de l'École 5, Ngaliema, Kinshasa" },
      { key: "henri", firstName: "Henri", lastName: "Bola", phone: "+243899002008", commune: "Bandalungwa", address: "Av. Kimbondo 60, Bandalungwa, Kinshasa", state: "archived" },
    ],
  },
  {
    key: "katanga",
    legalName: "Katanga Colis",
    status: "active",
    address: "Avenue Kapenda 23, Lubumbashi",
    coverage: "Lubumbashi",
    base: { lat: -11.664, lng: 27.483 },
    owner: { key: "katanga", firstName: "Olivier", lastName: "Kasongo", phone: "+243899001005" },
    couriers: [
      { key: "irene", firstName: "Irène", lastName: "Mwamba", phone: "+243899002009", address: "Avenue Lomami 12, Lubumbashi" },
      { key: "joel", firstName: "Joël", lastName: "Kyungu", phone: "+243899002010", address: "Quartier Bel-Air, Lubumbashi" },
    ],
  },
  {
    key: "kasai",
    legalName: "Pont Kasaï Livraison",
    status: "suspended",
    statusReason: "Test : partenariat suspendu",
    address: "Avenue de la Victoire 9, Kalamu, Kinshasa",
    coverage: "Kinshasa : Kalamu, Ngaba",
    base: { lat: -4.34, lng: 15.3 },
    owner: { key: "kasai", firstName: "Rachel", lastName: "Kapinga", phone: "+243899001006" },
    couriers: [
      { key: "kevin", firstName: "Kevin", lastName: "Mulumba", phone: "+243899002011", commune: "Kalamu", address: "Av. de la Victoire, Kalamu, Kinshasa" },
    ],
  },
  {
    key: "ancien",
    legalName: "Ancien Relais Colis",
    status: "ended",
    statusReason: "Test : partenariat terminé",
    address: "Avenue Université 3, Lemba, Kinshasa",
    coverage: "Kinshasa : Lemba",
    base: { lat: -4.4, lng: 15.32 },
    owner: { key: "ancien", firstName: "Serge", lastName: "Lobo", phone: "+243899001007" },
    couriers: [],
  },
];

type Tx = Prisma.TransactionClient;
type Access = {
  partenaire: string;
  role: string;
  nom: string;
  email: string;
  telephone: string;
  motDePasse: string;
  etat: string;
};
type Account = { userId: string; password: string };

class DryRun extends Error {}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function hostOf(value: string | undefined) {
  try {
    return new URL((value ?? "").trim()).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
/**
 * Poste de développement : base ET site en local. La base d'un VPS est souvent
 * elle aussi sur localhost, son adresse seule ne prouve donc rien.
 */
const IS_LOCAL =
  process.env.NODE_ENV !== "production" &&
  LOCAL_HOSTS.has(hostOf(process.env.DATABASE_URL)) &&
  LOCAL_HOSTS.has(hostOf(process.env.BETTER_AUTH_URL ?? "http://localhost:3000"));

function readPassword() {
  const custom = process.env.SEED_PARTNERS_PASSWORD?.trim() ?? "";
  if (custom && custom.length < 8) fail("SEED_PARTNERS_PASSWORD : 8 caractères au minimum.");
  if (IS_LOCAL) return custom || LOCAL_PASSWORD;
  if (process.env.SEED_PARTNERS_CONFIRM !== "OUI") {
    fail(
      "Ce serveur n'est pas un poste local. Pour créer ces comptes de test ici : " +
        "SEED_PARTNERS_CONFIRM=OUI SEED_PARTNERS_PASSWORD='…' pnpm seed:partners",
    );
  }
  if (custom.length < 12 || custom === LOCAL_PASSWORD) {
    fail("Serveur public : SEED_PARTNERS_PASSWORD doit être un mot de passe à vous, de 12 caractères ou plus.");
  }
  return custom;
}

const warnings: string[] = [];
const done = { partenaires: 0, comptes: 0, livreurs: 0, rattachements: 0, remis: 0, motsDePasse: 0 };

/** Numéro libre pour ce compte, sinon null (le numéro est unique). */
async function freePhone(tx: Tx, userId: string, raw: string, who: string) {
  const phone = normalizeAccountPhone(raw);
  if (!phone) {
    warnings.push(`${who} : numéro ${raw} illisible, compte créé sans numéro.`);
    return null;
  }
  const taken = await tx.user.findUnique({ where: { phone }, select: { id: true, email: true } });
  if (!taken || taken.id === userId) return phone;
  warnings.push(`${who} : ${phone} appartient déjà à ${taken.email}, compte créé sans numéro.`);
  return null;
}

/** Portefeuille et organisation système, comme à l'inscription. */
async function completeAccount(tx: Tx, userId: string, orgId: string) {
  await tx.wallet.upsert({
    where: { userId },
    create: { userId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  const member = await tx.member.findFirst({ where: { organizationId: orgId, userId } });
  if (!member) await tx.member.create({ data: { organizationId: orgId, userId, role: "member" } });
}

async function setPassword(tx: Tx, userId: string, password: string) {
  const current = await tx.account.findFirst({ where: { userId, providerId: "credential" } });
  if (current?.password && (await verifyPassword({ hash: current.password, password }))) return;
  const hash = await hashPassword(password);
  if (current) {
    await tx.account.update({ where: { id: current.id }, data: { password: hash } });
  } else {
    await tx.account.create({
      data: { id: `${ID}account_${userId}`, accountId: userId, providerId: "credential", userId, password: hash },
    });
  }
  done.motsDePasse += 1;
}

/** Naissance et CGU : sans elles, l'app couvre chaque écran d'une demande. */
async function openGates(tx: Tx, userId: string) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  await tx.user.update({
    where: { id: userId },
    data: {
      ...(user.birthDate ? {} : { birthDate: new Date("1995-05-15"), countryCode: user.countryCode ?? "CD" }),
      ...(needsTermsAcceptance(user.termsVersion)
        ? { termsVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: new Date() }
        : {}),
      ...(user.emailVerified ? {} : { emailVerified: true }),
    },
  });
}

/** Compte de test à identifiant fixe : créé une fois, mot de passe toujours remis. */
async function seedAccount(tx: Tx, person: Person, email: string, orgId: string, password: string): Promise<Account> {
  const id = `${ID}user_${person.key}`;
  const name = `${person.firstName} ${person.lastName}`;
  const existing = await tx.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    await tx.user.create({
      data: { id, name, email, emailVerified: true, phone: await freePhone(tx, id, person.phone, name) },
    });
    done.comptes += 1;
  }
  await openGates(tx, id);
  await completeAccount(tx, id, orgId);
  await setPassword(tx, id, password);
  return { userId: id, password };
}

async function seedCompany(tx: Tx, seed: SeedPartner) {
  const id = `${ID}${seed.key}`;
  const state = {
    isActive: seed.status === "active",
    suspendedAt: seed.status === "suspended" ? new Date() : null,
    endedAt: seed.status === "ended" ? new Date() : null,
    statusReason: seed.statusReason ?? null,
  };
  const existing = await tx.courierCompany.findUnique({ where: { id } });
  if (!existing) {
    done.partenaires += 1;
    return tx.courierCompany.create({
      data: {
        id,
        legalName: seed.legalName,
        phone: seed.owner.phone,
        email: `${seed.owner.key}@${DOMAIN}`,
        contactName: `${seed.owner.firstName} ${seed.owner.lastName}`,
        address: seed.address,
        coverage: seed.coverage,
        ...state,
      },
    });
  }
  if (RESET && partnerStatus(existing) !== seed.status) {
    done.remis += 1;
    return tx.courierCompany.update({ where: { id }, data: state });
  }
  return existing;
}

async function seedCourier(tx: Tx, seed: SeedCourier, partner: SeedPartner, companyId: string, zones: Map<string, { id: string; centerLat: number; centerLng: number }>) {
  const id = `${ID}courier_${seed.key}`;
  const zone = seed.commune ? zones.get(seed.commune) : undefined;
  if (seed.commune && !zone) warnings.push(`${seed.firstName} ${seed.lastName} : zone ${seed.commune} absente.`);
  const start = {
    companyId,
    zoneId: zone?.id ?? null,
    lat: zone?.centerLat ?? partner.base.lat,
    lng: zone?.centerLng ?? partner.base.lng,
    isAvailable: !seed.state,
    archivedAt: seed.state === "archived" ? new Date() : null,
    archivedReason: seed.state === "archived" ? "Test : livreur suspendu par Kuetu Shop" : null,
  };
  // Même numéro : la fiche créée par `pnpm db:seed` est reprise, pas doublée.
  const existing = await tx.courier.findFirst({ where: { OR: [{ id }, { phone: seed.phone }] } });
  if (!existing) {
    done.livreurs += 1;
    await tx.courier.create({
      data: {
        id,
        name: `${seed.firstName} ${seed.lastName}`,
        firstName: seed.firstName,
        lastName: seed.lastName,
        phone: seed.phone,
        address: seed.address,
        ...start,
      },
    });
    return;
  }
  if (RESET) {
    await tx.courier.update({
      where: { id: existing.id },
      data: { ...start, lastLat: null, lastLng: null, lastSeenAt: null },
    });
    done.remis += 1;
  } else if (!existing.companyId) {
    await tx.courier.update({ where: { id: existing.id }, data: { companyId } });
    done.rattachements += 1;
  }
}

/** Livreurs déjà en base, sans partenaire : le plus proche, puis le moins chargé. */
async function attachExisting(tx: Tx) {
  const free = await tx.courier.findMany({ where: { companyId: null }, orderBy: { createdAt: "asc" } });
  if (free.length === 0) return;
  const active = PARTNERS.filter((p) => p.status === "active").map((p) => ({ id: `${ID}${p.key}`, ...p.base }));
  const open = new Set(
    (
      await tx.courierCompany.findMany({
        where: { id: { in: active.map((p) => p.id) }, isActive: true, endedAt: null },
        select: { id: true },
      })
    ).map((c) => c.id),
  );
  const partners = active.filter((p) => open.has(p.id));
  if (partners.length === 0) {
    warnings.push(`${free.length} livreur(s) sans partenaire : aucun partenaire de test actif (relancer avec --reset).`);
    return;
  }
  const load = new Map<string, number>();
  for (const p of partners) load.set(p.id, await tx.courier.count({ where: { companyId: p.id } }));
  for (const courier of free) {
    const ranked = partners
      .map((p) => ({ id: p.id, km: haversineKm(courier.lat, courier.lng, p.lat, p.lng) }))
      .sort((a, b) => a.km - b.km);
    const near = ranked.filter((p) => p.km <= SAME_CITY_KM);
    const pool = near.length > 0 ? near : ranked.slice(0, 1);
    const target = pool.reduce((best, p) => (load.get(p.id)! < load.get(best.id)! ? p : best));
    await tx.courier.update({ where: { id: courier.id }, data: { companyId: target.id } });
    load.set(target.id, load.get(target.id)! + 1);
    done.rattachements += 1;
  }
}

/** Accès de connexion d'un livreur : compte existant, lié par numéro, ou créé. */
async function courierAccount(tx: Tx, courier: { id: string; name: string; phone: string; userId: string | null }, orgId: string, teamIds: Set<string>, password: string) {
  const seed = PARTNERS.flatMap((p) => p.couriers).find((c) => courier.id === `${ID}courier_${c.key}`);
  let userId = courier.userId;
  let created = false;
  if (!userId) {
    const phone = normalizeAccountPhone(courier.phone);
    const same = phone
      ? await tx.user.findUnique({ where: { phone }, select: { id: true, courierProfile: { select: { id: true } } } })
      : null;
    if (same && !same.courierProfile) {
      userId = same.id;
    } else {
      userId = `${ID}user_${seed?.key ?? courier.id}`;
      const local = seed ? `livreur.${seed.key}` : `livreur.${phone?.slice(-9) ?? courier.id}`;
      const email = `${local}@${DOMAIN}`;
      const mailTaken = await tx.user.findFirst({ where: { email }, select: { id: true } });
      await tx.user.create({
        data: {
          id: userId,
          name: courier.name,
          email: mailTaken ? `livreur.${courier.id.toLowerCase()}@${DOMAIN}` : email,
          emailVerified: true,
          phone: await freePhone(tx, userId, courier.phone, courier.name),
        },
      });
      created = true;
      done.comptes += 1;
    }
    await tx.courier.update({ where: { id: courier.id }, data: { userId } });
  }
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  await completeAccount(tx, userId, orgId);

  const ours = created || userId.startsWith(`${ID}user_`) || DEMO_ACCOUNTS.has(user.email);
  // L'accord aux CGU d'une vraie personne ne se fabrique pas : sur un serveur
  // public, seuls les comptes de test le reçoivent d'avance.
  if (ours && (IS_LOCAL || seed || DEMO_ACCOUNTS.has(user.email))) await openGates(tx, userId);

  if (ours || (EXISTING_PASSWORDS && !teamIds.has(userId))) {
    await setPassword(tx, userId, password);
    return { user, password };
  }
  return { user, password: teamIds.has(userId) ? "(inchangé, équipe Kuetu Shop)" : "(inchangé)" };
}

const STATUS_FR: Record<Status, string> = { active: "actif", suspended: "suspendu", ended: "terminé" };

async function seed(tx: Tx, password: string) {
  const org = await tx.organization.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true } });
  if (!org) throw new Error("Organisation système absente : lancer d'abord `pnpm db:seed`.");
  const zones = new Map((await tx.deliveryZone.findMany()).map((z) => [z.commune, z]));
  const team = await tx.member.findMany({
    where: { organizationId: org.id, role: { in: ["owner", "admin"] } },
    select: { userId: true },
  });
  const teamIds = new Set(team.map((m) => m.userId));

  const access: Access[] = [];
  for (const partner of PARTNERS) {
    const company = await seedCompany(tx, partner);
    const etat = STATUS_FR[partnerStatus(company)];
    for (const [person, role] of [[partner.owner, "owner"], [partner.manager, "manager"]] as const) {
      if (!person) continue;
      const account = await seedAccount(tx, person, `${person.key}@${DOMAIN}`, org.id, password);
      await tx.courierCompanyMember.upsert({
        where: { companyId_userId: { companyId: company.id, userId: account.userId } },
        create: { companyId: company.id, userId: account.userId, role },
        update: {},
      });
      const user = await tx.user.findUniqueOrThrow({ where: { id: account.userId } });
      access.push({
        partenaire: company.legalName,
        role: role === "owner" ? "responsable" : "gestionnaire",
        nom: user.name,
        email: user.email,
        telephone: user.phone ?? "-",
        motDePasse: account.password,
        etat,
      });
    }
    for (const courier of partner.couriers) await seedCourier(tx, courier, partner, company.id, zones);
  }

  await attachExisting(tx);

  const couriers = await tx.courier.findMany({
    include: { company: { select: { legalName: true, isActive: true, endedAt: true } } },
    orderBy: [{ company: { legalName: "asc" } }, { createdAt: "asc" }],
  });
  for (const courier of couriers) {
    const { user, password: shown } = await courierAccount(tx, courier, org.id, teamIds, password);
    const blocked = courier.company && partnerStatus(courier.company) !== "active";
    access.push({
      partenaire: courier.company?.legalName ?? "(aucun)",
      role: "livreur",
      nom: courier.name,
      email: user.email,
      telephone: user.phone ?? "-",
      motDePasse: shown,
      etat: courier.archivedAt
        ? "suspendu par Kuetu Shop"
        : blocked
          ? "partenaire inactif"
          : courier.isAvailable
            ? "disponible"
            : "en pause",
    });
  }
  return access;
}

function print(access: Access[]) {
  const columns: [keyof Access, string][] = [
    ["partenaire", "Partenaire"],
    ["nom", "Nom"],
    ["email", "E-mail"],
    ["telephone", "Téléphone"],
    ["motDePasse", "Mot de passe"],
    ["etat", "État"],
  ];
  const table = (title: string, rows: Access[]) => {
    const widths = columns.map(([key, label]) => Math.max(label.length, ...rows.map((r) => r[key].length)));
    const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ");
    console.log(`\n${title} (${rows.length})`);
    console.log(line(columns.map(([, label]) => label)));
    console.log(line(widths.map((w) => "-".repeat(w))));
    for (const row of rows) console.log(line(columns.map(([key]) => row[key])));
  };
  table("PARTENAIRES — espace /partner", access.filter((a) => a.role !== "livreur"));
  table("LIVREURS — espace /courier", access.filter((a) => a.role === "livreur"));
}

async function main() {
  for (const arg of args) if (!KNOWN_ARGS.has(arg)) fail(`Option inconnue : ${arg}`);
  if (!process.env.DATABASE_URL) fail("DATABASE_URL manquante.");
  const password = readPassword();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  let access: Access[] = [];
  try {
    // Tout ou rien : une erreur en route ne laisse pas un seed à moitié écrit.
    await prisma.$transaction(
      async (tx) => {
        access = await seed(tx, password);
        if (DRY) throw new DryRun();
      },
      { maxWait: 10_000, timeout: 120_000 },
    );
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  } finally {
    await prisma.$disconnect();
  }

  print(access);
  console.log(
    `\n${DRY ? "--dry-run, rien n'est écrit. Aurait créé" : "Créé"} : ${done.partenaires} partenaire(s), ` +
      `${done.livreurs} livreur(s), ${done.comptes} compte(s) ; ${done.rattachements} livreur(s) rattaché(s), ` +
      `${done.motsDePasse} mot(s) de passe posé(s)` +
      `${RESET ? `, ${done.remis} fiche(s) remise(s) à l'état de départ` : ""}. Aucune ligne supprimée.`,
  );
  for (const warning of warnings) console.warn(`Attention : ${warning}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
