/**
 * Demande du code PIN au moment de payer, côté navigateur. `fetchJson` et
 * `fetchPaymentJson` l'ouvrent quand le serveur répond PIN_REQUIRED, ou
 * PIN_SETUP_REQUIRED (panier) : le code se crée alors avant de payer.
 */
export type PinAmount = { currency: string; cents: number };

/** Ce que l'écran affiche : le serveur ne débitera jamais davantage. */
export type PinContext = { amounts: PinAmount[]; title?: string };

export type PinResult<T> = { res: Response; data: T };

export type PinAsk = PinContext & {
  id: number;
  /** Pas encore de code : proposer de le créer. */
  setup: boolean;
  /** Envoie l'opération avec ce code. */
  submit: (pin: string) => Promise<PinResult<unknown>>;
  done: (result: PinResult<unknown>) => void;
  cancel: () => void;
};

type Listener = () => void;
let current: PinAsk | null = null;
let serial = 0;
const listeners = new Set<Listener>();

function set(next: PinAsk | null) {
  current = next;
  listeners.forEach((listener) => listener());
}

export const pinStore = {
  get: () => current,
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  close: () => set(null),
};

const cancelled = <T>(): PinResult<T> => {
  const data = { error: "Paiement annulé", code: "PIN_CANCELLED" };
  return { res: Response.json(data, { status: 403 }), data: data as T };
};

export async function withPin<T>(
  url: string,
  init: RequestInit | undefined,
  pin: PinContext | undefined,
  send: (headers: Record<string, string>) => Promise<PinResult<T>>,
): Promise<PinResult<T>> {
  const first = await send({});
  const code = (first.data as { code?: unknown } | null)?.code;
  const setup = code === "PIN_SETUP_REQUIRED";
  if ((code !== "PIN_REQUIRED" && !setup) || init?.method?.toUpperCase() !== "POST" || typeof window === "undefined") {
    return first;
  }
  const path = new URL(url, window.location.origin).pathname;
  const amounts = pin?.amounts ?? [];

  return new Promise((resolve) => {
    current?.cancel();
    serial += 1;
    set({
      id: serial,
      setup,
      title: pin?.title,
      amounts,
      submit: async (value) => {
        const open = await fetch("/api/wallet/challenge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path,
            body: typeof init.body === "string" ? JSON.parse(init.body) : {},
            amounts: amounts.map((row) => ({ currency: row.currency, amountCents: row.cents })),
          }),
        });
        const data = (await open.json().catch(() => null)) as { challengeId?: string } | null;
        if (!open.ok || !data?.challengeId) return { res: open, data: data as T };
        return send({ "X-Payment-Challenge": data.challengeId, "X-Wallet-Pin": value });
      },
      done: (result) => resolve(result as PinResult<T>),
      cancel: () => resolve(cancelled<T>()),
    });
  });
}
