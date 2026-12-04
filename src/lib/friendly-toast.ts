/**
 * Toutes les alertes d'erreur passent par `toast.error` (≈ 300 appels) :
 * on traduit ici, une seule fois, les messages techniques en phrases lisibles
 * (comme `humanizeError` sur mobile). Hors connexion, le message l'explique
 * quel que soit le texte d'origine.
 */
import { toast } from "sonner";
import { errorText, friendlyError, isOffline } from "@/lib/errors";

type ErrorFn = typeof toast.error;

const PATCHED = Symbol.for("shipshop.friendlyToast");

function humanize(message: unknown): unknown {
  if (isOffline()) return errorText("offline");
  if (typeof message !== "string") return message;
  return friendlyError(message);
}

if (typeof window !== "undefined") {
  const target = toast as typeof toast & { [PATCHED]?: boolean };
  if (!target[PATCHED]) {
    const original: ErrorFn = toast.error.bind(toast);
    const wrapped: ErrorFn = (message, data) =>
      original(humanize(message) as Parameters<ErrorFn>[0], data);
    target.error = wrapped;
    target[PATCHED] = true;
  }
}

export {};
