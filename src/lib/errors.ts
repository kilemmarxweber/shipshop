/**
 * Messages d'erreur lisibles côté utilisateur (port de `ShipShop/src/errors.ts`).
 *
 * Aucun message technique (« Failed to fetch », « Load failed » de Safari,
 * « NetworkError » de Firefox, « Unexpected token < », code HTTP, Prisma…)
 * ne doit atteindre l'écran : on le traduit en une phrase courte, dans la
 * langue de l'app. Le texte brut reste disponible via `rawErrorMessage()`.
 */

export type ErrorLocale = "fr" | "en" | "pt";

export type ErrorKind =
  | "offline"
  | "unreachable"
  | "timeout"
  | "server"
  | "maintenance"
  | "unauthorized"
  | "forbidden"
  | "notFound"
  | "conflict"
  | "invalid"
  | "tooLarge"
  | "rateLimited"
  | "badResponse"
  | "upload"
  | "download"
  | "payment"
  | "socialLogin"
  | "cancelled"
  | "unknown";

const MESSAGES: Record<ErrorLocale, Record<ErrorKind, string>> = {
  fr: {
    offline:
      "Vous êtes hors connexion. Vérifiez votre Wi-Fi ou vos données mobiles, puis réessayez.",
    unreachable:
      "Impossible de joindre Kuetu Shop pour le moment. Vérifiez votre connexion et réessayez.",
    timeout:
      "La connexion est trop lente, le chargement n’a pas abouti. Réessayez dans un instant.",
    server:
      "Un problème temporaire est survenu de notre côté. Réessayez dans quelques instants.",
    maintenance:
      "Kuetu Shop est en maintenance. Le service revient très vite, merci de patienter.",
    unauthorized: "Votre session a expiré. Reconnectez-vous pour continuer.",
    forbidden: "Vous n’avez pas accès à cette action.",
    notFound: "Ce contenu n’existe plus ou n’est plus disponible.",
    conflict: "Cette action a déjà été effectuée.",
    invalid: "Certaines informations ne sont pas valides. Vérifiez et réessayez.",
    tooLarge: "Ce fichier est trop volumineux. Choisissez un fichier plus léger.",
    rateLimited:
      "Trop de tentatives d’affilée. Patientez quelques minutes avant de réessayer.",
    badResponse: "Les données n’ont pas pu être chargées. Réessayez dans un instant.",
    upload: "L’envoi du fichier a échoué. Vérifiez votre connexion et réessayez.",
    download: "Le téléchargement a échoué. Vérifiez votre connexion et réessayez.",
    payment:
      "La connexion a été coupée pendant le paiement. Vérifiez vos commandes avant de réessayer.",
    socialLogin:
      "La connexion avec ce compte n’a pas abouti. Réessayez ou connectez-vous avec votre e-mail ou téléphone.",
    cancelled: "Action annulée.",
    unknown: "Une erreur inattendue est survenue. Réessayez.",
  },
  en: {
    offline: "You are offline. Check your Wi-Fi or mobile data, then try again.",
    unreachable: "We can’t reach Kuetu Shop right now. Check your connection and try again.",
    timeout: "Your connection is too slow and loading didn’t finish. Try again in a moment.",
    server: "Something went wrong on our side. Please try again in a few moments.",
    maintenance:
      "Kuetu Shop is under maintenance. We’ll be back shortly, thanks for your patience.",
    unauthorized: "Your session has expired. Sign in again to continue.",
    forbidden: "You don’t have access to this action.",
    notFound: "This content no longer exists or is unavailable.",
    conflict: "This action has already been done.",
    invalid: "Some information isn’t valid. Please check and try again.",
    tooLarge: "This file is too large. Please choose a smaller one.",
    rateLimited: "Too many attempts in a row. Please wait a few minutes before trying again.",
    badResponse: "The data couldn’t be loaded. Try again in a moment.",
    upload: "The upload failed. Check your connection and try again.",
    download: "The download failed. Check your connection and try again.",
    payment: "The connection dropped during payment. Check your orders before trying again.",
    socialLogin:
      "Signing in with this account didn’t work. Try again or use your email or phone.",
    cancelled: "Action cancelled.",
    unknown: "An unexpected error occurred. Please try again.",
  },
  pt: {
    offline:
      "Está sem ligação à internet. Verifique o Wi-Fi ou os dados móveis e tente novamente.",
    unreachable:
      "Não é possível contactar o Kuetu Shop neste momento. Verifique a ligação e tente novamente.",
    timeout:
      "A ligação está demasiado lenta e o carregamento não terminou. Tente novamente daqui a pouco.",
    server:
      "Ocorreu um problema temporário do nosso lado. Tente novamente dentro de instantes.",
    maintenance: "O Kuetu Shop está em manutenção. Voltamos em breve, obrigado pela paciência.",
    unauthorized: "A sua sessão expirou. Inicie sessão novamente para continuar.",
    forbidden: "Não tem acesso a esta ação.",
    notFound: "Este conteúdo já não existe ou não está disponível.",
    conflict: "Esta ação já foi efetuada.",
    invalid: "Algumas informações não são válidas. Verifique e tente novamente.",
    tooLarge: "Este ficheiro é demasiado grande. Escolha um mais leve.",
    rateLimited:
      "Demasiadas tentativas seguidas. Aguarde alguns minutos antes de tentar novamente.",
    badResponse: "Não foi possível carregar os dados. Tente novamente daqui a pouco.",
    upload: "O envio do ficheiro falhou. Verifique a ligação e tente novamente.",
    download: "A transferência falhou. Verifique a ligação e tente novamente.",
    payment:
      "A ligação caiu durante o pagamento. Verifique as suas encomendas antes de tentar novamente.",
    socialLogin:
      "Não foi possível entrar com esta conta. Tente novamente ou use o seu e-mail ou telefone.",
    cancelled: "Ação cancelada.",
    unknown: "Ocorreu um erro inesperado. Tente novamente.",
  },
};

const SCREEN: Record<ErrorLocale, { title: string; retry: string; home: string }> = {
  fr: { title: "Oups, quelque chose s’est mal passé", retry: "Réessayer", home: "Accueil" },
  en: { title: "Oops, something went wrong", retry: "Try again", home: "Home" },
  pt: { title: "Ups, algo correu mal", retry: "Tentar novamente", home: "Início" },
};

/** Langue de l'app (posée sur <html lang> par l'I18nProvider). */
export function currentErrorLocale(): ErrorLocale {
  if (typeof document === "undefined") return "fr";
  const tag = document.documentElement.lang.slice(0, 2).toLowerCase();
  return tag === "en" || tag === "pt" ? tag : "fr";
}

export function errorText(kind: ErrorKind, locale = currentErrorLocale()): string {
  return MESSAGES[locale]?.[kind] ?? MESSAGES.fr[kind];
}

export function errorScreenText(locale = currentErrorLocale()) {
  return SCREEN[locale] ?? SCREEN.fr;
}

/** `navigator.onLine === false` est fiable (true ne l'est pas). */
export function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Hors ligne si le réseau de l'appareil est coupé, sinon serveur injoignable. */
export function networkKind(): ErrorKind {
  return isOffline() ? "offline" : "unreachable";
}

// Chrome « Failed to fetch », Safari « Load failed », Firefox « NetworkError
// when attempting to fetch resource », Node « fetch failed ».
const NETWORK_RE =
  /network request failed|failed to fetch|fetch failed|networkerror|load failed|network error|internet connection appears to be offline|unable to resolve host|ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|socket hang up|connection (was )?(reset|refused|lost|abort)|could not connect|SSL|certificate/i;
const TIMEOUT_RE = /time(d)?[\s-]?out|ETIMEDOUT|ECONNABORTED|request took too long|délai dépassé/i;
const CANCEL_RE = /\baborted\b|AbortError|the operation was aborted|cancell?ed|\bdismiss/i;

/** Vrai si le texte ressemble à une erreur système plutôt qu'à une phrase pour l'utilisateur. */
export function isTechnicalMessage(text: string | null | undefined): boolean {
  const value = (text ?? "").trim();
  if (!value) return true;
  if (NETWORK_RE.test(value) || TIMEOUT_RE.test(value)) return true;
  return (
    /<!DOCTYPE|<html|<\/[a-z]+>|__nextjs|turbopack/i.test(value) ||
    /\b(TypeError|SyntaxError|ReferenceError|RangeError|EvalError|URIError|AbortError|DOMException|NotAllowedError|SecurityError|QuotaExceededError|Exception|Invariant Violation|NaN)\b/.test(
      value,
    ) ||
    /\bE[A-Z]{3,}\b/.test(value) ||
    /unexpected (token|end of|character)|JSON\.parse|JSON Parse|is not a function|is not defined|is not an object|undefined is not|null is not|cannot read propert|cannot set propert|of undefined\b|of null\b|\[object \w+\]|\bat [\w.$<>]+ \(|\.(t|j)sx?:\d+|\bundefined\b|\bnull\b/i.test(
      value,
    ) ||
    /internal server error|bad gateway|service unavailable|gateway time|status code|\bHTTP\s?\d{3}\b|^\d{3}\b|\berror code\b|\berrno\b|\bprisma\b|\bpostgres\b|\bsqlstate\b|\bstack trace\b/i.test(
      value,
    ) ||
    /^(Error|Erreur)\s*:?\s*$/i.test(value) ||
    /^[A-Z0-9_]{6,}$/.test(value) ||
    /^[a-z0-9]+(_[a-z0-9]+)+$/.test(value)
  );
}

function kindFromText(text: string): ErrorKind {
  if (TIMEOUT_RE.test(text)) return "timeout";
  if (NETWORK_RE.test(text)) return networkKind();
  if (CANCEL_RE.test(text)) return "cancelled";
  if (/unexpected token|JSON|<!DOCTYPE|<html/i.test(text)) return "badResponse";
  return "unknown";
}

/** Type d'erreur à partir d'un code HTTP. */
export function kindFromStatus(status: number): ErrorKind {
  if (status === 0) return networkKind();
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404 || status === 410) return "notFound";
  if (status === 408 || status === 504) return "timeout";
  if (status === 409) return "conflict";
  if (status === 413) return "tooLarge";
  if (status === 429) return "rateLimited";
  if (status === 502 || status === 503) return "maintenance";
  if (status >= 500) return "server";
  if (status >= 400) return "invalid";
  return "unknown";
}

/** Vrai pour une annulation volontaire (feuille de partage fermée, fetch annulé…). */
export function isCancelError(error: unknown) {
  if (error && typeof error === "object" && "name" in error && error.name === "AbortError") {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return CANCEL_RE.test(message);
}

/** Message brut d'origine (debug / Sentry), jamais pour l'écran. */
export function rawErrorMessage(error: unknown): string {
  const raw = (error as { rawMessage?: unknown } | null)?.rawMessage;
  if (typeof raw === "string") return raw;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Convertit n'importe quelle erreur en message court et compréhensible.
 * - Erreur réseau / fetch (Chrome, Safari, Firefox) → « Vous êtes hors connexion… »
 * - Code HTTP → explication adaptée
 * - Message déjà humain (« Stock insuffisant ») → conservé
 * - `fallback` : phrase à utiliser si l'erreur est inconnue
 */
export function friendlyError(error: unknown, fallback?: string): string {
  const status =
    typeof (error as { status?: unknown } | null)?.status === "number"
      ? (error as { status: number }).status
      : null;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : typeof (error as { message?: unknown } | null)?.message === "string"
          ? (error as { message: string }).message
          : "";

  if (!isTechnicalMessage(message)) {
    if (status === null || status < 500 || message.length < 160) return message.trim();
  }
  if (status !== null && status > 0) return errorText(kindFromStatus(status));
  const kind = kindFromText(message);
  if (kind === "unknown" && fallback && !isTechnicalMessage(fallback)) return fallback;
  return errorText(kind);
}
