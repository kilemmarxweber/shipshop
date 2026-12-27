import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Découvrir les produits, boutiques et événements · ShipShop",
  description: "Parcourez les articles, les vidéos, les boutiques et les événements publiés sur ShipShop.",
  path: "/discover",
});

export default function DiscoverLayout({ children }: { children: React.ReactNode }) {
  return children;
}
