import type { AccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

/** Owner et admin : toutes les options plateforme. Seul l'owner peut supprimer l'org. */
export const PLATFORM_ROLES = ["owner", "admin"] as const;

export function isPlatformRole(role: string | null | undefined) {
  return role === "owner" || role === "admin";
}

/**
 * Réinitialiser le mot de passe d'un autre compte : celui qui le fait voit le
 * mot de passe provisoire, donc un admin ne doit pas pouvoir prendre le compte
 * d'un owner ou d'un autre admin. Un owner passe par « Mot de passe oublié ».
 */
export function canResetPassword(
  actorRole: string | null | undefined,
  targetRole: string | null | undefined,
) {
  if (targetRole === "owner") return false;
  if (targetRole === "admin") return actorRole === "owner";
  return isPlatformRole(actorRole);
}

/** Vendeur : peut inviter d'autres vendeurs (role forcé à member côté serveur). */
export const sellerMemberAc = defaultAc.newRole({
  organization: [],
  member: [],
  invitation: ["create"],
  team: [],
  ac: ["read"],
});

export const orgAccessControl = defaultAc as unknown as AccessControl;

export const orgRoles = {
  owner: ownerAc,
  admin: adminAc,
  member: sellerMemberAc,
};
