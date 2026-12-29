"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { SettingsCard, SettingsRow } from "@/components/profile/settings-ui";
import { ShopPicker, type ShopPickerShop } from "@/components/shop-picker";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Loading,
  PeoplePage,
} from "@/components/shop-users/ui";
import { fetchJson } from "@/lib/fetch-json";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  plural,
  shopUsersApi,
  type PeopleCategory,
} from "@/lib/shop-users-client";
import { usePartnerRole } from "@/lib/use-partner-role";
import { useRequireSession } from "@/lib/use-require-session";
import { useResource } from "@/lib/use-resource";
import { Bike, Briefcase, Building2, Info, Store, Users, type LucideIcon } from "lucide-react";
import { useState } from "react";

const CATEGORY: Record<PeopleCategory, { icon: LucideIcon; hint: string }> = {
  sellers: { icon: Store, hint: "Qui vend avec votre boutique" },
  customers: { icon: Users, hint: "Ceux qui ont acheté chez vous" },
  couriers: { icon: Bike, hint: "Ceux qui livrent vos commandes" },
  partners: { icon: Building2, hint: "Sociétés de livraison de vos livreurs" },
};

/** Boutique choisie : gardée en revenant d'une liste. */
let lastShopId = "";

async function loadShops() {
  const { res, data } = await fetchJson<{ shops?: ShopPickerShop[] }>("/api/shops?mine=1");
  if (!res.ok) throw new Error("Connexion impossible. Vérifiez votre réseau.");
  return data?.shops ?? [];
}

/** Paramètres de la boutique → Gestion des utilisateurs. */
export default function ShopUsersPage() {
  usePageBack({ fallbackHref: "/profile/settings/seller" });
  const { session } = useRequireSession();
  const partnerRole = usePartnerRole();
  const [picked, setPicked] = useState(lastShopId);
  const userId = session?.user?.id;
  const shops = useResource(userId ? `shops:${userId}` : null, loadShops);
  const rows = shops.data ?? [];
  const shopId = (rows.find((row) => row.id === picked) ?? rows[0])?.id ?? "";
  const summary = useResource(shopId ? `summary:${shopId}` : null, () =>
    shopUsersApi.summary(shopId),
  );
  if (!session) return <PageLoader />;

  function pick(id: string) {
    lastShopId = id;
    setPicked(id);
  }

  return (
    <PeoplePage
      title="Gestion des utilisateurs"
      subtitle="Gérez les personnes qui interagissent avec votre boutique."
    >
      {shops.loading ? (
        <Loading />
      ) : shops.error ? (
        <ErrorState message={shops.error} onRetry={shops.retry} />
      ) : !shopId ? (
        <EmptyState
          icon={Store}
          title="Aucune boutique"
          body="Ouvrez une boutique pour retrouver ici vos clients, livreurs et partenaires."
        />
      ) : (
        <>
          <ShopPicker shops={rows} value={shopId} onChange={pick} />
          {summary.data ? (
            <div className="grid grid-cols-1 gap-2.5 min-[340px]:grid-cols-2">
              {CATEGORIES.map((category) => {
                const { icon: Icon, hint } = CATEGORY[category];
                const counts = summary.data?.counts[category] ?? {
                  total: 0,
                  active: 0,
                  suspended: 0,
                };
                return (
                  <Card
                    key={category}
                    href={`/shops/users/${shopId}/${category}`}
                    className="gap-1.5"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="grid size-10 place-items-center rounded-xl bg-primary/14 text-primary">
                        <Icon aria-hidden className="size-5" />
                      </span>
                      <span className="text-[26px] leading-8 font-extrabold tabular-nums">
                        {counts.total}
                      </span>
                    </span>
                    <span className="text-base leading-5 font-extrabold">
                      {CATEGORY_LABEL[category]}
                    </span>
                    <span className="text-xs leading-4 text-muted-foreground">{hint}</span>
                    <span className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      <Badge tone="green" label={plural(counts.active, "actif", "actifs")} />
                      <Badge
                        tone={counts.suspended > 0 ? "red" : "grey"}
                        label={plural(counts.suspended, "suspendu", "suspendus")}
                      />
                    </span>
                  </Card>
                );
              })}
            </div>
          ) : summary.error ? (
            <ErrorState message={summary.error} onRetry={summary.retry} />
          ) : (
            <Loading />
          )}
          {summary.data && !summary.data.canManageCouriers ? (
            <div className="flex gap-2 rounded-[14px] border border-[rgba(127,127,140,0.22)] p-3 text-xs leading-[17px] text-muted-foreground">
              <Info aria-hidden className="size-[18px] shrink-0" />
              <p>
                Les livreurs sont gérés par l’équipe Kwetu Shop et leurs partenaires de livraison. Vous
                consultez ici ceux qui travaillent pour votre boutique.
              </p>
            </div>
          ) : null}
        </>
      )}
      {partnerRole && partnerRole !== "none" ? (
        <SettingsCard>
          <SettingsRow
            icon={Briefcase}
            accent
            label={
              partnerRole === "platform"
                ? "Partenaires de livraison (équipe Kwetu Shop)"
                : "Mon espace partenaire"
            }
            href="/partner"
          />
        </SettingsCard>
      ) : null}
    </PeoplePage>
  );
}
