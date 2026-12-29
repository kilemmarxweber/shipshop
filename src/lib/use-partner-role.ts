"use client";

import { fetchJson } from "@/lib/fetch-json";
import { authClient } from "@/lib/auth-client";
import { useEffect, useState } from "react";

/** `platform` : équipe Kwetu Shop ; `partner` : gère une société de livraison. */
export type PartnerRole = "platform" | "partner" | "none";

let memory: { userId: string; role: PartnerRole } | null = null;

/** Ce que le compte peut ouvrir côté partenaires (le serveur revérifie tout). */
export function usePartnerRole(): PartnerRole | null {
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const [loaded, setLoaded] = useState(memory);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchJson<{ role?: PartnerRole }>("/api/partners?pageSize=5").then(
      ({ res, data }) => {
        if (!alive || !res.ok) return;
        memory = { userId, role: data?.role ?? "none" };
        setLoaded(memory);
      },
    );
    return () => {
      alive = false;
    };
  }, [userId]);

  return loaded && loaded.userId === userId ? loaded.role : null;
}
