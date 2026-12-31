"use client";

import Link from "next/link";
import { usePageBack } from "@/components/back-nav-context";
import { TeamInvitationsList } from "@/components/seller/team-invitations";
import { authClient } from "@/lib/auth-client";

/** Ouvert depuis la notification d'invitation : accepter ou refuser. */
export default function TeamInvitationsPage() {
  usePageBack({ fallbackHref: "/shops" });
  const { data: session } = authClient.useSession();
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
    <div className="mx-auto max-w-xl space-y-3 px-4 pb-10 md:px-8">
      <h1 className="font-heading text-2xl font-extrabold">Invitations d’équipe</h1>
      <TeamInvitationsList emptyText="Aucune invitation en attente." />
      <Link href="/shops" className="block text-center text-sm font-bold text-primary">
        Voir mes boutiques
      </Link>
    </div>
  );
}
