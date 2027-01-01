import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Découvrir les produits, Business et événements · Kuetu Shop",
  description: "Parcourez les articles, les vidéos, les Business et les événements publiés sur Kuetu Shop.",
  path: "/discover",
});

export default function DiscoverLayout({ children }: { children: React.ReactNode }) {
  return children;
}
