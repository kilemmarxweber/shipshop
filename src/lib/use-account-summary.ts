"use client";

import type { BadgeRow } from "@/components/growth/account-badges";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import { fetchJson } from "@/lib/fetch-json";
import { parseCurrency, walletCents, type WalletBalances } from "@/lib/money";
import { useRequireSession } from "@/lib/use-require-session";
import { formatMoney } from "@/lib/utils";
import { WALLET_UPDATED_EVENT } from "@/lib/wallet-events";
import type { WorkAccount } from "@/lib/work-account";
import { useCallback, useEffect, useState } from "react";
import { rememberMyShops } from "@/lib/business/shop-kind-memory";
import { fetchMyShops } from "@/lib/my-shops";

export type AccountUser = {
  id?: string;
  name: string;
  email: string;
  phone: string | null;
  /** Compte créé par e-mail : numéro provisoire, à remplacer par le vrai. */
  temporaryPhone?: string | null;
  image: string | null;
  /** AAAA-MM-JJ. */
  birthDate?: string | null;
  /** Vérifiée sur la pièce d'identité : seul le support la corrige. */
  birthDateVerified?: boolean;
  /** Âge requis pour vendre dans le pays du compte. */
  sellerMinAge?: number;
};

export type KycStatus = "NONE" | "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";

export type AccountSummary = {
  user: AccountUser | null;
  /** Nouvelles coordonnées qui attendent la validation d'un admin. */
  contactReview: { email?: string; phone?: string | null } | null;
  /** Compte TikTok : l'e-mail passe par la vérification par code. */
  needsEmail: boolean;
  claimProvider: string | null;
  balance: string;
  kycStatus: KycStatus;
  isOwner: boolean;
  /** Propriétaire seul (pas admin) : rapport de la demande. */
  isPlatformOwner: boolean;
  isSeller: boolean;
  /** Livreur ou partenaire de livraison ; null : rôle inconnu. */
  work: WorkAccount | null;
  /** Compte de travail sans boutique : rien pour vendre dans les réglages. */
  workOnly: boolean;
  badges: BadgeRow[];
};

/** Dernier résumé lu : les sous-pages s'affichent sans repasser par le chargement. */
let memory: { userId: string; data: AccountSummary } | null = null;

async function readSummary(userId: string): Promise<AccountSummary> {
  const [profile, wallet, kyc, growth, shops] = await Promise.all([
    fetchJson<{
      user?: AccountUser;
      contactReview?: AccountSummary["contactReview"];
      needsEmail?: boolean;
      claimProvider?: string | null;
      work?: WorkAccount;
    }>("/api/profile"),
    fetchJson<{ wallet?: WalletBalances; displayCurrency?: string }>(
      "/api/wallet",
    ),
    fetchJson<{ kyc?: { status?: KycStatus } | null; isOwner?: boolean; isPlatformOwner?: boolean }>(
      "/api/kyc",
    ),
    fetchJson<{ badges?: BadgeRow[] }>("/api/growth/me"),
    fetchMyShops<{ shops?: { id: string }[] }>(),
  ]);
  rememberMyShops(userId, shops.data);
  const currency = parseCurrency(
    wallet.data?.displayCurrency ?? wallet.data?.wallet?.currency,
  );
  const cents = wallet.data?.wallet
    ? walletCents(wallet.data.wallet, currency)
    : 0;
  const kycStatus = kyc.data?.kyc?.status ?? "NONE";
  const isOwner = Boolean(kyc.data?.isOwner);
  const hasShop = (shops.data?.shops?.length ?? 0) > 0;
  const work = profile.data?.work ?? null;
  return {
    user: profile.data?.user ?? null,
    contactReview: profile.data?.contactReview ?? null,
    needsEmail: profile.data?.needsEmail === true,
    claimProvider: profile.data?.claimProvider ?? null,
    balance: formatMoney(cents, currency),
    kycStatus,
    isOwner,
    isPlatformOwner: Boolean(kyc.data?.isPlatformOwner),
    isSeller: hasShop || kycStatus === "APPROVED" || isOwner,
    work,
    workOnly: Boolean(work?.role) && !hasShop,
    badges: growth.data?.badges ?? [],
  };
}

/** Tout ce que les paramètres affichent du compte connecté. */
export function useAccountSummary() {
  const { session, allowed } = useRequireSession();
  const userId = session?.user?.id;
  const [state, setState] = useState(memory);

  const reload = useCallback(async () => {
    if (!userId) return;
    const data = await readSummary(userId);
    memory = { userId, data };
    setState(memory);
  }, [userId]);

  useEffect(() => {
    const refresh = () => void reload().catch(() => undefined);
    refresh();
    window.addEventListener(WALLET_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(WALLET_UPDATED_EVENT, refresh);
  }, [reload]);

  // Un autre compte a pu se connecter entre-temps : ne jamais montrer le sien.
  const summary = userId && state?.userId === userId ? state.data : null;
  return { session, allowed, summary, reload };
}

export function accountContact(summary: AccountSummary | null) {
  const email = summary?.user?.email ?? "";
  const temporary = summary?.user?.temporaryPhone;
  return {
    email: isPhoneBackedEmail(email) ? "" : email,
    phone:
      summary?.user?.phone ?? (temporary ? `${temporary} · provisoire` : ""),
  };
}

export const KYC_LABEL: Record<KycStatus, string> = {
  APPROVED: "Vérifié",
  PENDING: "En revue",
  REJECTED: "Refusé",
  DRAFT: "À faire",
  NONE: "À faire",
};
