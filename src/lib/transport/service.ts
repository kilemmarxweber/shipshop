import { Prisma, type TransportRate } from "@/generated/prisma/client";
import { CITY_SELECT } from "@/lib/geo/cities";
import { kmBetween } from "@/lib/geo/match";
import { writeAudit, type AuditCtx } from "@/lib/payments/ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import { OPEN_PARTNER } from "@/lib/shipments/open-partner";
import {
  TRANSPORT_MODES,
  classifyDelivery,
  periodsOverlap,
  transportOptions,
  MODE_LABEL,
  type DeliveryKind,
  type Parcel,
  type TransportMode,
} from "@/lib/transport/rules";

/** Refus expliqué à l'équipe, avec le code HTTP à renvoyer. */
export class TransportError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "TransportError";
  }
}

const isoDay = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** Tarif tel que les règles et l'écran le lisent : jours en AAAA-MM-JJ. */
export const rateView = <R extends TransportRate>(rate: R) => ({
  ...rate,
  validFrom: isoDay(rate.validFrom),
  validTo: isoDay(rate.validTo),
});

export type RateInput = {
  mode: TransportMode;
  providerId: string | null;
  pricePerKgCents: number | null;
  minCents: number;
  currency: string;
  volumetricDivisor: number | null;
  minDays: number | null;
  maxDays: number | null;
  /** Route internationale : douane et formalités par envoi. Null : la boutique l'indique. */
  customsCents: number | null;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
};

type Tx = Prisma.TransactionClient;

/** Enregistre un tarif. La route est verrouillée : deux ajouts simultanés ne peuvent pas se chevaucher. */
async function putRate(tx: Tx, audit: AuditCtx, routeId: string, input: RateInput, existing?: TransportRate) {
  if (input.validFrom && input.validTo && input.validTo < input.validFrom) {
    throw new TransportError(400, "La date de fin est avant la date de début");
  }
  if (input.minDays != null && input.maxDays != null && input.maxDays < input.minDays) {
    throw new TransportError(400, "Le délai maximum est inférieur au délai minimum");
  }
  if (input.providerId) {
    const provider = await tx.transportProvider.findUnique({ where: { id: input.providerId } });
    if (!provider) throw new TransportError(400, "Transporteur inconnu");
    if (!provider.modes.includes(input.mode)) {
      throw new TransportError(400, `${provider.name} ne propose pas ce moyen : ${MODE_LABEL[input.mode]}`);
    }
  }
  const route = await tx.transportRoute.update({
    where: { id: routeId },
    data: { updatedAt: new Date() },
    select: { kind: true },
  });
  if (input.customsCents != null && route.kind !== "INTERNATIONAL") {
    throw new TransportError(400, "La douane ne concerne que les routes entre deux pays");
  }
  if (input.isActive) {
    const others = await tx.transportRate.findMany({
      where: {
        routeId,
        mode: input.mode,
        providerId: input.providerId,
        isActive: true,
        ...(existing ? { id: { not: existing.id } } : {}),
      },
    });
    if (others.some((other) => periodsOverlap(rateView(other), input))) {
      throw new TransportError(
        409,
        `Un tarif ${MODE_LABEL[input.mode]} du même transporteur existe déjà sur cette période : modifiez-le, ou changez les dates`,
      );
    }
  }
  const day = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`) : null);
  const data = { ...input, validFrom: day(input.validFrom), validTo: day(input.validTo) };
  const rate = existing
    ? await tx.transportRate.update({ where: { id: existing.id }, data })
    : await tx.transportRate.create({ data: { ...data, routeId } });
  await writeAudit(tx, {
    ...audit,
    action: existing ? "TRANSPORT_RATE_UPDATED" : "TRANSPORT_RATE_CREATED",
    detail: { rateId: rate.id, routeId, ...(existing ? { before: terms(existing) } : {}), after: terms(rate) },
  });
  return rate;
}

/** Ce qui change le prix, pour l'historique. */
function terms(rate: TransportRate) {
  const { mode, providerId, pricePerKgCents, minCents, currency, volumetricDivisor, customsCents, isActive } = rate;
  return {
    mode,
    providerId,
    pricePerKgCents,
    minCents,
    currency,
    volumetricDivisor,
    customsCents,
    isActive,
    validFrom: isoDay(rate.validFrom),
    validTo: isoDay(rate.validTo),
  };
}

export async function createRate(audit: AuditCtx, routeId: string, input: RateInput) {
  const [rate] = await createRates(audit, routeId, [input]);
  return rate!;
}

/** Plusieurs moyens sur une route, tous ou aucun. */
export async function createRates(audit: AuditCtx, routeId: string, inputs: RateInput[]) {
  return prisma.$transaction(async (tx) => {
    if (!(await tx.transportRoute.findUnique({ where: { id: routeId }, select: { id: true } }))) {
      throw new TransportError(404, "Route introuvable");
    }
    const created: Awaited<ReturnType<typeof putRate>>[] = [];
    for (const input of inputs) created.push(await putRate(tx, audit, routeId, input));
    return created;
  });
}

export async function updateRate(audit: AuditCtx, id: string, patch: Partial<RateInput>) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.transportRate.findUnique({ where: { id } });
    if (!existing) throw new TransportError(404, "Tarif introuvable");
    const { mode, providerId, pricePerKgCents, minCents, currency, volumetricDivisor, minDays, maxDays, customsCents, validFrom, validTo, isActive } =
      rateView(existing);
    const current = {
      mode,
      providerId,
      pricePerKgCents,
      minCents,
      currency,
      volumetricDivisor,
      minDays,
      maxDays,
      customsCents,
      validFrom,
      validTo,
      isActive,
    };
    return putRate(tx, audit, existing.routeId, { ...current, ...patch }, existing);
  });
}

/** Crée la route et ses moyens de transport, dans un sens ou dans les deux. */
export async function createRoute(
  audit: AuditCtx,
  input: { fromCityId: string; toCityId: string; kind: "REGIONAL" | "INTERCITY"; bothWays: boolean; rates: RateInput[] },
) {
  if (input.fromCityId === input.toCityId) {
    throw new TransportError(400, "Départ et arrivée sont la même ville : c'est une livraison locale, gérée par les zones");
  }
  return prisma.$transaction(async (tx) => {
    const cities = await tx.city.findMany({
      where: { id: { in: [input.fromCityId, input.toCityId] } },
      select: { id: true, countryIso: true },
    });
    const from = cities.find((city) => city.id === input.fromCityId);
    const to = cities.find((city) => city.id === input.toCityId);
    if (!from || !to) throw new TransportError(400, "Ville inconnue");
    const kind = from.countryIso === to.countryIso ? input.kind : "INTERNATIONAL";
    const ways = input.bothWays ? [[from, to], [to, from]] : [[from, to]];
    const created: string[] = [];
    for (const [a, b] of ways) {
      const pair = { fromCityId: a!.id, toCityId: b!.id };
      if (await tx.transportRoute.findUnique({ where: { fromCityId_toCityId: pair }, select: { id: true } })) {
        // Le sens demandé doit être nouveau ; un retour déjà réglé est laissé tel quel.
        if (a === from) throw new TransportError(409, "Cette route existe déjà : ajoutez-y le moyen de transport");
        continue;
      }
      const route = await tx.transportRoute.create({ data: { ...pair, kind } });
      for (const rate of input.rates) await putRate(tx, audit, route.id, rate);
      created.push(route.id);
    }
    return { created };
  });
}

/**
 * Relie une ville à toutes les autres villes actives de son pays, en une fois,
 * avec les moyens et prix choisis par l'équipe. Une route qui existe déjà garde
 * ses moyens et ses prix.
 */
export async function openRoutesFrom(
  audit: AuditCtx,
  input: { fromCityId: string; bothWays: boolean; rates: RateInput[] },
) {
  if (input.rates.length === 0) {
    throw new TransportError(400, "Choisissez au moins un moyen de transport : sans lui, rien ne serait proposé");
  }
  return prisma.$transaction(
    async (tx) => {
      const from = await tx.city.findUnique({ where: { id: input.fromCityId }, select: { id: true, countryIso: true } });
      if (!from) throw new TransportError(400, "Ville inconnue");
      const others = await tx.city.findMany({
        where: { countryIso: from.countryIso, isActive: true, id: { not: from.id } },
        select: { id: true },
      });
      const existing = await tx.transportRoute.findMany({
        where: { OR: [{ fromCityId: from.id }, { toCityId: from.id }] },
        select: { fromCityId: true, toCityId: true },
      });
      const known = new Set(existing.map((route) => `${route.fromCityId}>${route.toCityId}`));
      const created: string[] = [];
      let kept = 0;
      for (const other of others) {
        const ways = input.bothWays ? [[from.id, other.id], [other.id, from.id]] : [[from.id, other.id]];
        for (const [fromCityId, toCityId] of ways) {
          if (known.has(`${fromCityId}>${toCityId}`)) {
            kept += 1;
            continue;
          }
          const route = await tx.transportRoute.create({
            data: { fromCityId: fromCityId!, toCityId: toCityId!, kind: "INTERCITY" },
          });
          for (const rate of input.rates) await putRate(tx, audit, route.id, rate);
          created.push(route.id);
        }
      }
      return { created, kept };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

export type TransportEstimate = NonNullable<Awaited<ReturnType<typeof estimateTransport>>>;

/**
 * Type de livraison entre deux villes et moyens disponibles aujourd'hui. Les
 * montants sont une estimation : seul le colis pesé par la boutique fait foi.
 * Null si une des villes est inconnue ou fermée.
 */
export async function estimateTransport(input: {
  fromCityId: string;
  toCityId: string;
  parcels: Parcel[] | null;
  /** Même pays, aucune route ouverte : la boutique fixe le prix elle-même. */
  onQuote?: boolean;
}) {
  const [cities, route, zones, partners] = await withDbRetry(() =>
    Promise.all([
      prisma.city.findMany({
        where: { id: { in: [input.fromCityId, input.toCityId] }, isActive: true, country: { isActive: true } },
        select: CITY_SELECT,
      }),
      prisma.transportRoute.findUnique({
        where: { fromCityId_toCityId: { fromCityId: input.fromCityId, toCityId: input.toCityId } },
        include: { rates: { include: { provider: { select: { id: true, name: true, isActive: true } } } } },
      }),
      prisma.deliveryZone.count({ where: { cityId: input.toCityId, isActive: true } }),
      prisma.destinationPartner.findMany({
        where: { cityId: input.toCityId, ...OPEN_PARTNER },
        select: { company: { select: { couriers: { where: { archivedAt: null }, select: { id: true }, take: 1 } } } },
      }),
    ]),
  );
  const from = cities.find((city) => city.id === input.fromCityId);
  const to = cities.find((city) => city.id === input.toCityId);
  if (!from || !to) return null;

  const kind: DeliveryKind = classifyDelivery(from, to, route?.kind);
  // Les dates de validité se lisent au jour de la ville de départ.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: from.province?.timezone ?? from.country.timezone }).format(new Date());
  const rates = route?.isActive
    ? route.rates.filter((rate) => rate.provider?.isActive !== false).map(rateView)
    : [];
  let options = transportOptions(kind, rates, day, input.parcels).map(({ rate, cost }) => ({
    rateId: rate.id,
    mode: rate.mode,
    provider: rate.provider?.name ?? null,
    pricePerKgCents: rate.pricePerKgCents,
    minCents: rate.minCents,
    currency: rate.currency,
    volumetricDivisor: rate.volumetricDivisor,
    minDays: rate.minDays,
    maxDays: rate.maxDays,
    /** Envoi international : douane prévue par l'équipe. Null : à confirmer par la boutique. */
    customsCents: rate.customsCents,
    billableGrams: cost?.billableGrams ?? null,
    /** Null : poids inconnu, ou prix sur devis. */
    amountCents: cost?.amountCents ?? null,
  }));
  const open = options.length > 0;
  const quotable = !open && (kind === "INTERCITY" || kind === "REGIONAL");
  if (quotable && input.onQuote) {
    options = TRANSPORT_MODES.map((mode) => ({
      rateId: `devis:${mode}`,
      mode,
      provider: null,
      pricePerKgCents: null,
      minCents: 0,
      currency: "USD",
      volumetricDivisor: null,
      minDays: null,
      maxDays: null,
      customsCents: null,
      billableGrams: null,
      amountCents: null,
    }));
  }
  return {
    kind,
    from: { id: from.id, name: from.name, country: from.country.name },
    to: { id: to.id, name: to.name, country: to.country.name },
    distanceKm: Math.round(kmBetween(from, to)),
    /** Livraison possible : zone locale ouverte, ou au moins un moyen sur la route. */
    covered: kind === "LOCAL" ? zones > 0 : options.length > 0,
    /** Un partenaire reçoit les colis dans la ville d'arrivée ; sinon, retrait chez le transporteur. */
    partner: partners.length > 0,
    /** Il peut aussi livrer à domicile : zones ouvertes et au moins un livreur. */
    finalDelivery: zones > 0 && partners.some(({ company }) => company.couriers.length > 0),
    options,
    /** Sans route : transport sur devis, seulement si l'acheteur le demande. */
    onQuote: quotable,
  };
}
