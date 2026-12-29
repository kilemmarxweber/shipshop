import { Prisma } from "@/generated/prisma/client";
import { storedCategory } from "@/lib/categories";
import { WANTED_TTL_DAYS } from "@/lib/wanted";
import { NEED_FRESHNESS_S, NEED_INTEREST_WEIGHT, needKey } from "@/lib/wanted-need";

type Tx = Prisma.TransactionClient;

export type NeedInput = {
  title: string;
  category: string;
  condition: "NEW_SHOP" | "USED";
  city: string;
};

/** Article recherché de cette demande, créé au besoin. */
export async function needIdFor(tx: Tx, input: NeedInput) {
  const key = {
    titleKey: needKey(input.title),
    category: storedCategory(input.category, input.title),
    condition: input.condition,
    cityKey: needKey(input.city),
  };
  const where = { titleKey_category_condition_cityKey: key };
  const select = { id: true } as const;
  const known = await tx.wantedNeed.findUnique({ where, select });
  if (known) return known.id;
  // Deux personnes peuvent créer le même article au même instant : la seconde
  // attend la première, puis reprend son article.
  await tx.wantedNeed.createMany({ data: [key], skipDuplicates: true });
  return (await tx.wantedNeed.findUniqueOrThrow({ where, select })).id;
}

/**
 * Recompte les deux indicateurs et le classement des articles donnés, à partir
 * des demandes et des intérêts réels. À appeler dans la transaction qui a
 * ouvert, fermé ou modifié une demande.
 *
 * Les lignes sont verrouillées d'abord, dans l'ordre : la requête suivante voit
 * alors ce qu'une transaction concurrente vient de valider, sans oubli. Le verrou
 * est « NO KEY » : ajouter une demande ou un intérêt en pose un sur l'article, et
 * un verrou plus fort bloquerait deux personnes l'une par l'autre.
 */
export async function refreshNeeds(tx: Tx, ids: (string | null | undefined)[]) {
  const needIds = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort();
  if (!needIds.length) return;
  await tx.$queryRaw`
    SELECT 1 AS ok FROM "wanted_need" WHERE "id" IN (${Prisma.join(needIds)}) ORDER BY "id" FOR NO KEY UPDATE`;
  const now = new Date();
  await tx.$executeRaw`
    UPDATE "wanted_need" n SET
      "requestCount" = c."requests",
      "interestCount" = c."interested",
      "lastRequestAt" = COALESCE(c."lastAt", n."lastRequestAt"),
      "activeSince" = c."since",
      "budgetMinCents" = c."budgetMin",
      "budgetMaxCents" = c."budgetMax",
      "score" = CASE WHEN c."buyers" = 0 THEN 0 ELSE
        LN(c."buyers") / LN(2.0::float8)
        + ${NEED_INTEREST_WEIGHT}::float8 * LN(1 + c."interested") / LN(2.0::float8)
        + EXTRACT(EPOCH FROM c."lastAt")::float8 / ${NEED_FRESHNESS_S}::float8 END,
      "updatedAt" = ${now}
    FROM (
      SELECT o."id", o."requests", o."lastAt", o."since", o."buyers"::float8 AS "buyers",
        o."budgetMin", o."budgetMax",
        CASE WHEN o."requests" = 0 THEN 0 ELSE
          (SELECT COUNT(*)::int FROM "wanted_interest" i
            WHERE i."needId" = o."id" AND i."createdAt" >= o."since") END AS "interested"
      FROM (
        SELECT w."id",
          COUNT(r."id")::int AS "requests",
          COUNT(DISTINCT r."buyerId") AS "buyers",
          MAX(r."createdAt") AS "lastAt",
          -- Deux monnaies ne se comparent pas : pas de fourchette dans ce cas.
          CASE WHEN COUNT(DISTINCT r."currency") = 1 THEN MIN(r."budgetCents") END AS "budgetMin",
          CASE WHEN COUNT(DISTINCT r."currency") = 1 THEN MAX(r."budgetCents") END AS "budgetMax",
          -- Plus personne ne cherchait l'article : une nouvelle vague commence. Un
          -- intérêt vaut le temps d'une demande : les plus anciens ne comptent plus.
          CASE WHEN w."requestCount" = 0 AND COUNT(r."id") > 0
            THEN MIN(r."createdAt") - make_interval(days => ${WANTED_TTL_DAYS}::int)
            ELSE w."activeSince" END AS "since"
        FROM "wanted_need" w
        LEFT JOIN "wanted_request" r
          ON r."needId" = w."id" AND r."status" = 'OPEN' AND r."expiresAt" > ${now}
        WHERE w."id" IN (${Prisma.join(needIds)})
        GROUP BY w."id"
      ) o
    ) c
    WHERE n."id" = c."id"`;
}
