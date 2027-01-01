"use client";

import Link from "next/link";
import { LossPanel } from "@/components/delivery/loss-panel";
import { PageLoader } from "@/components/page-loader";
import { authClient } from "@/lib/auth-client";

/** Réservé à l'équipe Kuetu Shop : l'API refuse les autres comptes (403). */
export default function AdminLossesPage() {
  const { data: session, isPending } = authClient.useSession();
  if (isPending) return <PageLoader label="Colis perdus" />;
  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          Connexion
        </Link>
      </div>
    );
  }
  return (
    <div className="px-4 pb-8 pt-2 md:px-8">
      <h1 className="font-heading text-lg font-bold">Colis perdus</h1>
      <p className="mb-3 mt-1 max-w-prose text-xs text-muted-foreground">
        Déclarés par les sociétés de livraison. 24 h après, la société est débitée
        ou facturée, puis l&apos;article est racheté au prix de la commande, ou l&apos;acheteur remboursé.
      </p>
      <LossPanel />
    </div>
  );
}
