"use client";

import type { BadgeRow } from "@/components/growth/account-badges";
import { isPhoneBackedEmail } from "@/lib/auth-register";
import { fetchJson } from "@/lib/fetch-json";
import { parseCurrency, walletCents, type WalletBalances } from "@/lib/money";
import { useRequireSession } from "@/lib/use-require-session";
import { formatMoney } from "@/lib/utils";
import { WALLET_UPDATED_EVENT } from "@/lib/wallet-events";
import { useCallback, useEffect, useState } from "react";

export type AccountUser = {
  name: string;
  email: string;
  phone: string | null;
  /** Compte créé par e-mail : numéro provisoire, à remplacer par le vrai. */
  temporaryPhone?: string | null;
  image: string | null;
};

export type KycStatus = "NONE" | "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";

export type AccountSummary = {
  user: AccountUser | null;
  /** Compte TikTok : l'e-mail passe par la vérification par code. */
  needsEmail: boolean;
  claimProvider: string | null;
  balance: string;
  kycStatus: KycStatus;
  isOwner: boolean;
  isSeller: boolean;
  badges: BadgeRow[];
};

/** Dernier résumé lu : les sous-pages s'affichent sans repasser par le chargement. */
let memory: { userId: string; data: AccountSummary } | null = null;

async function readSummary(): Promise<AccountSummary> {
  const [profile, wallet, kyc, growth, shops] = await Promise.all([
    fetchJson<{
      user?: AccountUser;
      needsEmail?: boolean;
      claimProvider?: string | null;
    }>("/api/profile"),
    fetchJson<{ wallet?: WalletBalances; displayCurrency?: string }>(
      "/api/wallet",
    ),
    fetchJson<{ kyc?: { status?: KycStatus } | null; isOwner?: boolean }>(
      "/api/kyc",
    ),
    fetchJson<{ badges?: BadgeRow[] }>("/api/growth/me"),
    fetchJson<{ shops?: { id: string }[] }>("/api/shops?mine=1"),
  ]);
  const currency = parseCurrency(
    wallet.data?.displayCurrency ?? wallet.data?.wallet?.currency,
  );
  const cents = wallet.data?.wallet
    ? walletCents(wallet.data.wallet, currency)
    : 0;
  const kycStatus = kyc.data?.kyc?.status ?? "NONE";
  const isOwner = Boolean(kyc.data?.isOwner);
  return {
    user: profile.data?.user ?? null,
    needsEmail: profile.data?.needsEmail === true,
    claimProvider: profile.data?.claimProvider ?? null,
    balance: formatMoney(cents, currency),
    kycStatus,
    isOwner,
    isSeller:
      (shops.data?.shops?.length ?? 0) > 0 ||
      kycStatus === "APPROVED" ||
      isOwner,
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
    const data = await readSummary();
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
