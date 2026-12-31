"use client";

import { IdCard, Megaphone, Package, Plus, Receipt, Store, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { isTeamShop, type TeamShopAccess } from "@/components/seller/team-invitations";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
import { ROLE_HINTS, ROLE_LABELS, type ShopRole } from "@/lib/business/roles";
import { fetchJson } from "@/lib/fetch-json";
import { fetchMyShops } from "@/lib/my-shops";

type TeamShop = TeamShopAccess & {
  name: string;
  slug: string;
  logoUrl?: string | null;
  owner?: { name?: string | null } | null;
  _count?: { products?: number };
};

/**
 * Boutiques où le compte est équipier (pas propriétaire) : son rôle, les
 * raccourcis que ce rôle permet, et « Quitter ». `version` relit la liste
 * (après une invitation acceptée).
 */
export function TeamShops({ version = 0 }: { version?: number }) {
  const [shops, setShops] = useState<TeamShop[]>([]);
  const [leaving, setLeaving] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirmDialog();

  const [left, setLeft] = useState(0);

  useEffect(() => {
    let alive = true;
    void fetchMyShops<{ shops?: TeamShop[] }>({ team: true }).then(({ res, data }) => {
      if (alive && res.ok) setShops((data?.shops ?? []).filter(isTeamShop));
    });
    return () => {
      alive = false;
    };
  }, [version, left]);

  async function leave(shop: TeamShop) {
    const sure = await confirm({
      title: "Quitter l’équipe ?",
      description: `Tu n’auras plus accès à ${shop.name}. Il faudra une nouvelle invitation pour revenir.`,
      confirmLabel: "Quitter",
      cancelLabel: "Retour",
    });
    if (!sure) return;
    setLeaving(shop.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/shops/${encodeURIComponent(shop.slug)}/team/me`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        toast.error(data?.error ?? "Impossible de quitter l’équipe");
        return;
      }
      toast.success(`Tu as quitté l’équipe de ${shop.name}`);
      setLeft((value) => value + 1);
    } finally {
      setLeaving(null);
    }
  }

  if (!shops.length) return null;

  return (
    <section className="mb-6 space-y-2">
      <h2 className="font-heading text-sm font-semibold">Boutiques de ton équipe ({shops.length})</h2>
      <div className="grid items-start gap-2 sm:grid-cols-2 sm:gap-3">
        {shops.map((shop) => {
          const role = shop.myRole as ShopRole;
          const can = (permission: string) => Boolean(shop.permissions?.includes(permission));
          const products = shop._count?.products ?? 0;
          const links = [
            { label: "Entrer", icon: Store, href: `/shop/${shop.slug}`, show: true },
            { label: "Produits", icon: Package, href: `/shops/products?shopId=${shop.id}`, show: can("catalog.read") },
            { label: "Publier", icon: Plus, href: `/publish?shopId=${shop.id}`, show: can("catalog.write") },
            { label: "Commandes", icon: Receipt, href: "/shops/orders", show: can("orders.read") },
            { label: "Équipe", icon: Users, href: `/shops/team?shopId=${shop.id}`, show: can("team.manage") },
            // ShopCreator : accepter ou refuser les promoteurs en live.
            { label: "Promoteurs", icon: Megaphone, href: `/shops/promoters?shopId=${shop.id}`, show: can("promo.manage") },
          ].filter((item) => item.show);
          return (
            <article key={shop.id} className="overflow-hidden rounded-2xl border border-[rgba(127,127,140,0.22)] bg-card">
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="grid size-[42px] shrink-0 place-items-center overflow-hidden rounded-xl bg-primary font-extrabold text-primary-foreground">
                  {shop.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={shop.logoUrl} alt="" className="size-full object-cover" />
                  ) : (
                    shop.name.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-extrabold">{shop.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[ROLE_LABELS[role], `${products} produit${products > 1 ? "s" : ""}`, shop.owner?.name]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </div>
              <div className="flex flex-wrap gap-2 px-3.5 pb-3">
                {links.map(({ label, icon: Icon, href }) => (
                  <Link
                    key={label}
                    href={href}
                    className="flex min-h-10 min-w-[88px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[rgba(127,127,140,0.14)] text-[13px] font-bold no-underline hover:bg-[rgba(127,127,140,0.22)]"
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    {label}
                  </Link>
                ))}
              </div>
              <div className="flex items-start gap-3 border-t border-[rgba(127,127,140,0.22)] px-3.5 py-2.5">
                <IdCard aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  <span className="block text-sm font-bold text-foreground">Ton rôle : {ROLE_LABELS[role]}</span>
                  {ROLE_HINTS[role]}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="font-extrabold text-destructive"
                  disabled={leaving != null}
                  onClick={() => void leave(shop)}
                >
                  {leaving === shop.id ? "…" : "Quitter"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
      <ConfirmDialog />
    </section>
  );
}
