"use client";

import { ProductShelf } from "@/components/profile/product-shelf";
import { Bookmark } from "lucide-react";

/** « Favoris » : les articles gardés de côté, visibles de leur seul auteur. */
export default function FavoriteProductsPage() {
  return (
    <ProductShelf
      kind="favorites"
      title="Favoris"
      icon={Bookmark}
      emptyTitle="Aucun favori"
      emptyText="Touche le signet d’un article pour le garder ici. Toi seul vois cette liste."
    />
  );
}
