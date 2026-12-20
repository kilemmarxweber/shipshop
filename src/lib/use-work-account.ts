"use client";

import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import type { WorkAccount } from "@/lib/work-account";
import { useEffect, useState } from "react";

let memory: { userId: string; work: WorkAccount | null } | null = null;

/**
 * Compte livreur ou partenaire de livraison : profil et menus adaptés. Le
 * serveur applique lui-même la règle « pas de boutique ».
 */
export function useWorkAccount() {
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const [loaded, setLoaded] = useState(memory);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchJson<{ work?: WorkAccount }>("/api/profile").then(({ res, data }) => {
      if (!alive) return;
      // Réseau coupé : le dernier rôle connu reste affiché.
      if (!res.ok && memory?.userId === userId) return;
      memory = { userId, work: data?.work ?? null };
      setLoaded(memory);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  const known = loaded && loaded.userId === userId ? loaded : null;
  return { work: known?.work ?? null, loading: Boolean(userId) && !known };
}

/** Pourquoi ce compte n'ouvre pas de boutique, ou null s'il le peut. */
export function noShopReason(work: WorkAccount | null) {
  if (!work || work.canOpenShop) return null;
  return work.courier
    ? "Ce compte est un compte livreur : il ne peut pas ouvrir de boutique. Tu peux acheter et commander normalement."
    : "Ce compte gère un partenaire de livraison : il ne peut pas ouvrir de boutique.";
}
