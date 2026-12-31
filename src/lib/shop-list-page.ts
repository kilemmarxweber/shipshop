import type { Prisma } from "@/generated/prisma/client";

/** La liste de l'administrateur se lit par pages (`?mine=1&take=30&cursor=…&q=…`). */
const PAGE_MAX = 100;

/** `null` : pas de pages demandées, on renvoie tout (anciennes applications). */
export function shopPageParams(params: URLSearchParams) {
  const take = Math.min(PAGE_MAX, Math.trunc(Number(params.get("take") ?? 0)));
  if (!(take > 0)) return null;
  return {
    take,
    cursor: params.get("cursor"),
    q: params.get("q")?.trim().slice(0, 80) ?? "",
  };
}

/** Recherche par nom du Business, adresse de page ou propriétaire. */
export function shopSearch(q: string): Prisma.ShopWhereInput {
  const contains = { contains: q, mode: "insensitive" as const };
  return { OR: [{ name: contains }, { slug: contains }, { owner: { name: contains } }, { owner: { email: contains } }] };
}
