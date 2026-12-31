"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useParams } from "next/navigation";

import { authClient } from "@/lib/auth-client";
import { myShopBySlug } from "@/lib/business/shop-kind-memory";
import { loadingMyShop, loadingShop } from "@/lib/business/shop-words";

/** Phrase écrite par le serveur, qui connaît le type de la boutique ouverte. */
const VisitorText = createContext<ReactNode>(loadingShop());

export function ShopLoadingProvider({ text, children }: { text: ReactNode; children: ReactNode }) {
  return <VisitorText.Provider value={text}>{children}</VisitorText.Provider>;
}

/** « Chargement de la pharmacie… », ou « de ma pharmacie » chez soi. */
export function ShopLoadingText() {
  const visitor = useContext(VisitorText);
  const { slug } = useParams<{ slug: string }>();
  const { data: session } = authClient.useSession();
  const mine = myShopBySlug(session?.user?.id, slug);
  return mine ? loadingMyShop([mine.kind]) : visitor;
}
