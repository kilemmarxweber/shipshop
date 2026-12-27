import { withPin, type PinContext } from "@/lib/wallet-pin/prompt";

function isAbortOrNetwork(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "AbortError") return true;
  return /NetworkError|Failed to fetch|Load failed|aborted|ECONNRESET|ECONNREFUSED|ETIMEDOUT/i.test(
    message,
  );
}

/**
 * Parse a fetch Response as JSON, tolerating empty bodies and network/abort.
 * `pin` : montant affiché, pour les routes qui dépensent le portefeuille.
 */
export async function fetchJson<T = unknown>(
  input: RequestInfo | URL,
  init?: RequestInit & { pin?: PinContext },
): Promise<{ res: Response; data: T | null }> {
  const { pin, ...rest } = init ?? {};
  return withPin(String(input), rest, pin, (extra) => {
    const headers = new Headers(rest.headers);
    for (const [key, value] of Object.entries(extra)) headers.set(key, value);
    return send<T>(input, { ...rest, headers });
  });
}

async function send<T>(
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<{ res: Response; data: T | null }> {
  let res: Response;
  try {
    res = await fetch(input, init);
  } catch (error) {
    if (isAbortOrNetwork(error)) {
      return {
        res: new Response(null, { status: 503, statusText: "Network Error" }),
        data: null,
      };
    }
    throw error;
  }
  const text = await res.text();
  if (!text) {
    return { res, data: null };
  }
  try {
    return { res, data: JSON.parse(text) as T };
  } catch {
    return { res, data: null };
  }
}
