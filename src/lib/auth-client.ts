"use client";

import { createAuthClient } from "better-auth/react";
import {
  inferAdditionalFields,
  organizationClient,
} from "better-auth/client/plugins";
import { orgAccessControl, orgRoles } from "@/lib/org-access";

const client = createAuthClient({
  plugins: [
    inferAdditionalFields({
      user: {
        phone: {
          type: "string",
          required: false,
        },
      },
    }),
    organizationClient({
      ac: orgAccessControl,
      roles: orgRoles,
    }),
  ],
});

/**
 * Réponse de session sans compte (page d'un portail Wi-Fi à la place de notre
 * réponse, réponse incomplète) : comme si personne n'était connecté. Lire
 * `session.user` dessus faisait tomber toute la page, connexion comprise.
 */
function useSession(): ReturnType<typeof client.useSession> {
  const state = client.useSession();
  return state.data && !state.data.user ? { ...state, data: null } : state;
}

export const authClient = new Proxy(client, {
  get: (target, key) => (key === "useSession" ? useSession : Reflect.get(target, key)),
});
