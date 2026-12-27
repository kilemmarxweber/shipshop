import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { walletPinFailure } from "@/lib/security/wallet-pin/guard";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { pinStatus, setFrozen, verifyPin } from "@/lib/security/wallet-pin/pin";

const unauthorized = () => NextResponse.json({ error: "Non authentifié" }, { status: 401 });

/** POST — geler le portefeuille : sans PIN, pour aller vite (téléphone perdu). */
export async function POST() {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  try {
    await setFrozen(userId, true);
  } catch (error) {
    return walletPinFailure(error);
  }
  walletSecurityNotice({
    userId,
    event: "wallet_frozen",
    severity: "moderate",
    title: "Portefeuille gelé",
    body: "Plus aucun paiement ni retrait n'est possible tant que tu ne le dégèles pas avec ton code PIN.",
    message: true,
  });
  return NextResponse.json(await pinStatus(userId));
}

/** DELETE — dégeler, avec l'en-tête `X-Wallet-Pin`. */
export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  try {
    await verifyPin(userId, req.headers.get("x-wallet-pin")?.trim() ?? "");
    await setFrozen(userId, false);
  } catch (error) {
    return walletPinFailure(error);
  }
  walletSecurityNotice({
    userId,
    event: "wallet_unfrozen",
    severity: "moderate",
    title: "Portefeuille dégelé",
    body: "Les paiements et les retraits sont de nouveau possibles.",
    message: true,
  });
  return NextResponse.json(await pinStatus(userId));
}
