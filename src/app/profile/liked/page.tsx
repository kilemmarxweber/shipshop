"use client";

import { ProductShelf } from "@/components/profile/product-shelf";
import { Heart } from "lucide-react";

/** « J'aime » : les produits que l'utilisateur a aimés. */
export default function LikedProductsPage() {
  return (
    <ProductShelf
      kind="liked"
      title="J’aime"
      icon={Heart}
      emptyTitle="Aucun article aimé"
      emptyText="Touche ♥ sur un article du fil pour le retrouver ici."
    />
  );
}
