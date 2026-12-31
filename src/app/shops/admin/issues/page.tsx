"use client";

import Link from "next/link";
import { OrderIssuesAdmin } from "@/components/order-issues-admin";
import { PageLoader } from "@/components/page-loader";
import { authClient } from "@/lib/auth-client";

/** Réservé à l'équipe Kuetu Shop : l'API refuse les autres comptes (403). */
export default function AdminIssuesPage() {
  const { data: session, isPending } = authClient.useSession();
  if (isPending) return <PageLoader label="Soucis après remise" />;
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
      <h1 className="font-heading text-lg font-bold">Soucis après remise</h1>
      <p className="mt-1 max-w-prose text-xs text-muted-foreground">
        Envoyés avec « Signaler un souci ». L&apos;article est remboursé en
        entier ; la livraison seulement si le livreur n&apos;a jamais récupéré
        l&apos;article.
      </p>
      <OrderIssuesAdmin />
    </div>
  );
}
