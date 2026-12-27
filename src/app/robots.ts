import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/seo";

/**
 * Espaces personnels et de gestion hors de la recherche. `/api/` reste permis :
 * les fiches se remplissent par l'API quand un moteur affiche la page.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/shops/", "/shops$", "/profile", "/cart", "/messages", "/orders", "/wallet", "/publish", "/studio", "/deal/"],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
