/**
 * Règles pures du moteur de notifications (testées sans base).
 */

export const NOTIFY_CATEGORIES = [
  "messages",
  "orders",
  "delivery",
  "shops",
  "promotions",
  "sponsored",
  "recommendations",
  "shopstreak",
  "security",
] as const;

export type NotifyCategory = (typeof NOTIFY_CATEGORIES)[number];
export type NotifyPriority = "critical" | "high" | "normal" | "low";

export type PreferenceRow = {
  messages: boolean;
  orders: boolean;
  delivery: boolean;
  followedShops: boolean;
  promotions: boolean;
  sponsored: boolean;
  recommendations: boolean;
  shopStreak: boolean;
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string;
  dailyLimit: number;
};

export const DEFAULT_PREFERENCES: PreferenceRow = {
  messages: true,
  orders: true,
  delivery: true,
  followedShops: true,
  promotions: true,
  sponsored: false,
  recommendations: true,
  shopStreak: true,
  quietStart: null,
  quietEnd: null,
  timezone: "Africa/Kinshasa",
  dailyLimit: 8,
};

/** Une catégorie coupée bloque l'envoi. La sécurité n'est pas désactivable. */
export function categoryAllowed(category: string, prefs: PreferenceRow) {
  switch (category) {
    case "security":
      return true;
    case "messages":
      return prefs.messages;
    case "orders":
      return prefs.orders;
    case "delivery":
      return prefs.delivery;
    case "shops":
      return prefs.followedShops;
    case "promotions":
      return prefs.promotions;
    case "sponsored":
      return prefs.promotions && prefs.sponsored;
    case "recommendations":
      return prefs.recommendations;
    case "shopstreak":
      return prefs.shopStreak;
    default:
      return true;
  }
}

/** Les envois critiques et prioritaires ne comptent pas dans la limite du jour. */
export function countsTowardDailyLimit(priority: string) {
  return priority === "normal" || priority === "low";
}

function minutesOf(hhmm: string | null) {
  if (!hhmm) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

/** Minutes depuis minuit dans le fuseau donné. */
export function localMinutes(date: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return h * 60 + m;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes() + 60;
  }
}

/**
 * Heures silencieuses : renvoie la date de fin si `now` est dedans, sinon null.
 * Gère les plages qui passent minuit (22:00 → 07:00).
 */
export function quietUntil(
  now: Date,
  prefs: Pick<PreferenceRow, "quietStart" | "quietEnd" | "timezone">,
): Date | null {
  const start = minutesOf(prefs.quietStart);
  const end = minutesOf(prefs.quietEnd);
  if (start == null || end == null || start === end) return null;
  const current = localMinutes(now, prefs.timezone);
  const inside =
    start < end
      ? current >= start && current < end
      : current >= start || current < end;
  if (!inside) return null;
  let wait = end - current;
  if (wait <= 0) wait += 24 * 60;
  return new Date(now.getTime() + wait * 60_000);
}

/**
 * Décision avant envoi : SEND, DEFER (heures silencieuses) ou SKIP (raison).
 * Les priorités critique et haute ignorent les heures silencieuses
 * (la haute part sans son, voir `pushSound`).
 */
export function decide(input: {
  category: string;
  priority: string;
  prefs: PreferenceRow;
  sentToday: number;
  now: Date;
  expiresAt?: Date | null;
}):
  | { action: "send" }
  | { action: "defer"; until: Date }
  | { action: "skip"; reason: string } {
  if (input.expiresAt && input.expiresAt.getTime() <= input.now.getTime()) {
    return { action: "skip", reason: "expired" };
  }
  if (!categoryAllowed(input.category, input.prefs)) {
    return { action: "skip", reason: "category_disabled" };
  }
  if (
    countsTowardDailyLimit(input.priority) &&
    input.prefs.dailyLimit > 0 &&
    input.sentToday >= input.prefs.dailyLimit
  ) {
    return { action: "skip", reason: "daily_limit" };
  }
  if (input.priority === "normal" || input.priority === "low") {
    const until = quietUntil(input.now, input.prefs);
    if (until) return { action: "defer", until };
  }
  return { action: "send" };
}

export function pushSound(priority: string, quiet: boolean) {
  if (priority === "critical") return "default";
  if (quiet) return null;
  return priority === "low" ? null : "default";
}

/**
 * Version des canaux créés par l'app (src/push.ts, CHANNEL_VERSION).
 * Un canal Android est figé à sa création : pour changer son / importance,
 * l'app crée de nouveaux id (`messages_v2`). Garder les deux en phase.
 */
export const ANDROID_CHANNEL_VERSION = "v2";

/** Canal Android (créé par l'app) par catégorie. */
export function androidChannel(category: string) {
  return `${baseAndroidChannel(category)}_${ANDROID_CHANNEL_VERSION}`;
}

function baseAndroidChannel(category: string) {
  switch (category) {
    case "messages":
      return "messages";
    case "delivery":
      return "delivery";
    case "orders":
      return "orders";
    case "shops":
      return "shops";
    case "promotions":
    case "sponsored":
    case "recommendations":
    case "shopstreak":
      return "promotions";
    case "security":
      return "security";
    default:
      return "default";
  }
}

/** Backoff : 30 s, 2 min, 10 min, 1 h, 6 h. */
export function retryDelayMs(attempt: number) {
  const steps = [30_000, 120_000, 600_000, 3_600_000, 21_600_000];
  return steps[Math.min(Math.max(attempt, 1), steps.length) - 1];
}

export const MAX_ATTEMPTS = 5;
