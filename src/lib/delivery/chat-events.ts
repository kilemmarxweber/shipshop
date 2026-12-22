/**
 * Réveil des écrans de discussion de livraison. Un écran ouvert garde une
 * requête en attente ; elle est réveillée dès qu'un message arrive ou est lu,
 * au lieu de relire la base à intervalle fixe. Sans activité, rien ne tourne.
 *
 * Le site tourne en un seul processus (PM2) : un bus en mémoire suffit. À la
 * fin de l'attente, l'écran relit de toute façon l'état réel en base.
 */

type Bus = Map<string, Set<() => void>>;

const store = globalThis as unknown as { __deliveryChatBus?: Bus };
const bus: Bus = (store.__deliveryChatBus ??= new Map());

/** Au-delà, l'écran repart sur une relecture simple (pas d'accumulation). */
const MAX_WAITERS_PER_ORDER = 20;
const MAX_WAITERS = 5_000;
let waiting = 0;

/** Un message est arrivé ou a été lu : on réveille les écrans de la course. */
export function publishChat(orderId: string) {
  const waiters = bus.get(orderId);
  if (!waiters) return;
  bus.delete(orderId);
  for (const wake of waiters) wake();
}

/**
 * Attend un changement de la discussion. `true` : il y a du nouveau ;
 * `false` : délai écoulé, requête abandonnée ou trop d'écrans en attente.
 */
export function waitForChat(orderId: string, ms: number, signal?: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const current = bus.get(orderId);
    if (signal?.aborted || waiting >= MAX_WAITERS || (current?.size ?? 0) >= MAX_WAITERS_PER_ORDER) {
      resolve(false);
      return;
    }
    let done = false;
    const finish = (changed: boolean) => {
      if (done) return;
      done = true;
      waiting -= 1;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const set = bus.get(orderId);
      set?.delete(wake);
      if (set && set.size === 0) bus.delete(orderId);
      resolve(changed);
    };
    const wake = () => finish(true);
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), ms);
    signal?.addEventListener("abort", onAbort);
    waiting += 1;
    const set = current ?? new Set<() => void>();
    set.add(wake);
    bus.set(orderId, set);
  });
}
