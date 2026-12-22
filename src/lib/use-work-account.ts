"use client";

import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import type { WorkAccount } from "@/lib/work-account";
import { useEffect, useSyncExternalStore } from "react";

type Known = { userId: string; work: WorkAccount | null; ok: boolean };

let memory: Known | null = null;
let pending: { userId: string; promise: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const partnerKey = (userId: string) => `shipshop.partner:${userId}`;

/** Dernier rôle connu sur cet appareil : pas d'éclair de l'accueil acheteur. */
function savedPartner(userId: string) {
  try {
    const value = localStorage.getItem(partnerKey(userId));
    return value === null ? null : value === "1";
  } catch {
    return null;
  }
}

/** Une seule requête à la fois, partagée par tous les écrans montés. */
function load(userId: string) {
  if (pending?.userId === userId) return pending.promise;
  const promise = fetchJson<{ work?: WorkAccount }>("/api/profile")
    .then(({ res, data }) => {
      // Réseau coupé : le dernier rôle connu reste affiché.
      if (!res.ok && memory?.userId === userId) return;
      memory = { userId, work: data?.work ?? null, ok: res.ok };
      if (res.ok) {
        try {
          localStorage.setItem(partnerKey(userId), memory.work?.role === "partner" ? "1" : "0");
        } catch {
          // Stockage refusé : le rôle sera relu au prochain chargement.
        }
      }
      for (const listener of listeners) listener();
    })
    .finally(() => {
      if (pending?.promise === promise) pending = null;
    });
  pending = { userId, promise };
  return promise;
}

/**
 * Compte livreur ou partenaire de livraison : profil et menus adaptés. Le
 * serveur applique lui-même la règle « pas de boutique ».
 */
export function useWorkAccount() {
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const known = useSyncExternalStore(
    subscribe,
    () => (memory && memory.userId === userId ? memory : null),
    () => null,
  );

  useEffect(() => {
    if (userId) void load(userId);
  }, [userId]);

  return { work: known?.work ?? null, loading: Boolean(userId) && !known };
}

type PartnerState = "yes" | "no" | "unknown";

function partnerState(userId: string | undefined): PartnerState {
  if (!userId) return "no";
  if (memory?.userId === userId && memory.ok) {
    return memory.work?.role === "partner" ? "yes" : "no";
  }
  const saved = savedPartner(userId);
  if (saved !== null) return saved ? "yes" : "no";
  return memory?.userId === userId ? "no" : "unknown";
}

/**
 * Compte partenaire de livraison : pas d'achat, pas d'abonnement, pas
 * d'accueil acheteur. `ready` : rôle connu (serveur, ou dernier rôle gardé).
 */
export function usePartnerState() {
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;
  const state = useSyncExternalStore(
    subscribe,
    () => partnerState(userId),
    (): PartnerState => "unknown",
  );

  useEffect(() => {
    // Les cartes sont nombreuses : on ne relit le serveur qu'une fois.
    if (userId && memory?.userId !== userId) void load(userId);
  }, [userId]);

  return {
    partner: state === "yes",
    ready: !isPending && (!userId || state !== "unknown"),
  };
}

/** Vrai pour un compte partenaire de livraison (cartes, boutons d'achat). */
export function usePartnerAccount() {
  return usePartnerState().partner;
}

/** Pourquoi ce compte n'ouvre pas de boutique, ou null s'il le peut. */
export function noShopReason(work: WorkAccount | null) {
  if (!work || work.canOpenShop) return null;
  return work.courier && work.role !== "partner"
    ? "Ce compte est un compte livreur : il ne peut pas ouvrir de boutique. Tu peux acheter et commander normalement."
    : "Ce compte gère un partenaire de livraison : il ne peut pas ouvrir de boutique.";
}
