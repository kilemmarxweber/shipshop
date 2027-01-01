import { NextResponse } from "next/server";
import { accountCountryIso } from "@/lib/age.server";
import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { listActiveCities } from "@/lib/geo/cities";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * GET — pays et villes proposés à la saisie. `?country=CD` limite les villes.
 * `delivers` : la livraison locale est ouverte dans la ville.
 * Un pays sans ville est listé : Kuetu Shop n'y est pas encore ouvert.
 * `homeCountry` et `canEdit` concernent le compte connecté.
 */
export async function GET(req: Request) {
  const country = new URL(req.url).searchParams.get("country")?.toUpperCase() || null;
  const userId = (await getSession())?.user.id;
  const [countries, cities, homeCountry, admin] = await Promise.all([
    withDbRetry(() =>
      prisma.country.findMany({
        where: { isActive: true },
        select: { iso2: true, name: true, currency: true, dialCode: true },
      }),
    ),
    listActiveCities(country),
    userId ? accountCountryIso(userId) : null,
    userId ? requirePlatformDeliveryAdmin(userId) : null,
  ]);
  return NextResponse.json({
    // Ordre français : « Égypte » se range avec les E.
    countries: countries.sort((a, b) => a.name.localeCompare(b.name, "fr")),
    cities: cities.map((c) => ({
      id: c.id,
      name: c.name,
      countryIso: c.countryIso,
      provinceId: c.provinceId,
      provinceName: c.province?.name ?? "",
      lat: c.lat,
      lng: c.lng,
      delivers: c.delivers,
    })),
    homeCountry,
    canEdit: admin?.ok === true,
  });
}
