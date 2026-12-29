"use client";

import Link from "next/link";
import { SupervisionPanel } from "@/components/supervision/admin-panel";
import { PageLoader } from "@/components/page-loader";
import { authClient } from "@/lib/auth-client";

/** Réservé à l'équipe Kwetu Shop : l'API refuse les autres comptes (403). */
export default function AdminSupervisionPage() {
  const { data: session, isPending } = authClient.useSession();
  if (isPending) return <PageLoader label="Supervision" />;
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
      <h1 className="font-heading text-lg font-bold">Supervision des livraisons</h1>
      <p className="mb-3 mt-1 max-w-prose text-xs text-muted-foreground">
        Sociétés de livraison : ponctualité, plaintes, incidents, demandes et sanctions.
      </p>
      <SupervisionPanel />
    </div>
  );
}
