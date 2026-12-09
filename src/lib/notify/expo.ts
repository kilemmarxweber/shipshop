/**
 * Client Expo Push Service (passerelle vers FCM et APNs).
 * Les clés FCM / APNs restent dans EAS. Le serveur n'a besoin que de
 * EXPO_ACCESS_TOKEN si la « sécurité renforcée » est activée sur le projet.
 */

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";

export const EXPO_BATCH_SIZE = 100;
export const EXPO_RECEIPT_BATCH_SIZE = 1000;

export type ExpoMessage = {
  to: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  priority?: "default" | "normal" | "high";
  channelId?: string;
  /** Boutons d'action déclarés dans l'app (ex. « message » : Répondre / Lu). */
  categoryId?: string;
  badge?: number;
  ttl?: number;
  threadId?: string;
  tag?: string;
  collapseId?: string;
  interruptionLevel?: "active" | "critical" | "passive" | "time-sensitive";
  /** Image affichée dans la notification (Android direct, iOS via extension). */
  richContent?: { image?: string };
};

export type ExpoTicket =
  | { status: "ok"; id: string }
  | { status: "error"; message: string; details?: { error?: string } };

export type ExpoReceipt = {
  status: "ok" | "error";
  message?: string;
  details?: { error?: string };
};

export class ExpoHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
  get retryable() {
    return this.status === 429 || this.status >= 500;
  }
}

export function isExpoPushToken(token: string) {
  return /^(ExponentPushToken|ExpoPushToken)\[[^\]]{10,}\]$/.test(token.trim());
}

function headers() {
  const h: Record<string, string> = {
    accept: "application/json",
    "accept-encoding": "gzip, deflate",
    "content-type": "application/json",
  };
  const token = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

/** Envoie au plus 100 messages ; les tickets reviennent dans le même ordre. */
export async function sendExpoBatch(messages: ExpoMessage[]): Promise<ExpoTicket[]> {
  if (!messages.length) return [];
  if (messages.length > EXPO_BATCH_SIZE) {
    throw new Error(`Lot Expo > ${EXPO_BATCH_SIZE}`);
  }
  const res = await fetch(SEND_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ExpoHttpError(res.status, `Expo push ${res.status} ${text.slice(0, 200)}`);
  }
  const json = (await res.json()) as {
    data?: ExpoTicket[];
    errors?: { code: string; message: string }[];
  };
  if (!Array.isArray(json.data)) {
    const code = json.errors?.[0]?.code ?? "UNKNOWN";
    throw new ExpoHttpError(code === "TOO_MANY_REQUESTS" ? 429 : 500, `Expo push ${code}`);
  }
  return json.data;
}

export async function getExpoReceipts(
  ids: string[],
): Promise<Record<string, ExpoReceipt>> {
  if (!ids.length) return {};
  const res = await fetch(RECEIPTS_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ ids: ids.slice(0, EXPO_RECEIPT_BATCH_SIZE) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new ExpoHttpError(res.status, `Expo receipts ${res.status}`);
  }
  const json = (await res.json()) as { data?: Record<string, ExpoReceipt> };
  return json.data ?? {};
}
