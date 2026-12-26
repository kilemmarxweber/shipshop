/**
 * Changer le numéro ou l'e-mail, c'est changer où arrivent les codes de
 * « mot de passe oublié » : la session ouverte ne suffit pas à le prouver.
 */
import { hasRealEmail } from "@/lib/email-claim";
import { normalizeAccountPhone, reachablePhone } from "@/lib/phone";

export type Contacts = { email?: string | null; phone?: string | null };

/** Le compte peut-il déjà être joint ? Sinon il n'y a rien à détourner. */
export function hasReachableContact(current: Contacts) {
  return Boolean(reachablePhone(current.phone)) || hasRealEmail(current.email);
}

/** `undefined` : champ non modifié par la demande. */
export function changesContact(current: Contacts, next: Contacts) {
  const email =
    next.email !== undefined &&
    (next.email ?? "").trim().toLowerCase() !== (current.email ?? "").trim().toLowerCase();
  const phone =
    next.phone !== undefined &&
    (normalizeAccountPhone(next.phone ?? "") ?? next.phone ?? "") !==
      (normalizeAccountPhone(current.phone ?? "") ?? current.phone ?? "");
  return email || phone;
}

export function needsContactProof(current: Contacts, next: Contacts) {
  return hasReachableContact(current) && changesContact(current, next);
}
