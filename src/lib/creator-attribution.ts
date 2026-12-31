/**
 * ShopCreator sur le site : `/product/:id?via=CODE` signale l'ouverture au
 * serveur, qui seul attribue la vente (dernier lien ouvert dans les 7 jours).
 * Sans compte, l'ouverture attend sur l'appareil et part à la connexion.
 * Rien n'est envoyé avec le paiement : un lien falsifié ne change aucun montant.
 */
import { fetchJson } from "@/lib/fetch-json";

const KEY = "ss_creator_visits";
/** Ancienne clé (identifiant envoyé avec la commande) : vidée. */
const OLD_KEY = "ss_creator";
const TTL_MS = 7 * 86_400_000;
const MAX = 50;
const CODE_FORMAT = /^[A-Za-z0-9_-]{3,32}$/;

/** `code` pour un lien, `liveId` pour un produit choisi dans le live d'un promoteur. */
type Visit = { productId: string; code?: string; liveId?: string; at: number };

const sameOrigin = (a: Visit, b: Omit<Visit, "at">) =>
  a.productId === b.productId && a.code === b.code && a.liveId === b.liveId;

function storage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(): Visit[] {
  const store = storage();
  if (!store) return [];
  try {
    const rows = JSON.parse(store.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(rows)) return [];
    const now = Date.now();
    return (rows as Visit[]).filter(
      (row) =>
        typeof row?.productId === "string" &&
        (typeof row.code === "string" || typeof row.liveId === "string") &&
        now - row.at < TTL_MS,
    );
  } catch {
    return [];
  }
}

function write(rows: Visit[]) {
  try {
    storage()?.setItem(KEY, JSON.stringify(rows.slice(-MAX)));
  } catch {
    /* stockage plein ou refusé : l'ouverture est perdue, sans gravité */
  }
}

/** Fiche ouverte par le lien d'un promoteur. */
export function rememberCreatorVisit(productId: string, code: string | null | undefined) {
  if (!productId || !code || !CODE_FORMAT.test(code)) return;
  try {
    window.sessionStorage.removeItem(OLD_KEY);
  } catch {
    /* ignore */
  }
  record({ productId, code });
}

/** Produit choisi pendant le live d'un promoteur (live `creatorPromo`). */
export function rememberCreatorLiveVisit(productId: string, liveId: string) {
  if (!productId || !liveId) return;
  record({ productId, liveId });
}

function record(visit: Omit<Visit, "at">) {
  // Une ouverture par produit et par origine : la plus récente.
  const others = read().filter((row) => !sameOrigin(row, visit));
  write([...others, { ...visit, at: Date.now() }]);
  void flushCreatorVisits();
}

let flushing: Promise<void> | null = null;

/** Envoie les ouvertures en attente ; à attendre avant un paiement. */
export function flushCreatorVisits() {
  flushing ??= send().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function send() {
  for (let sent = 0; sent < MAX; sent += 1) {
    const visit = read()[0];
    if (!visit) return;
    let status: number;
    try {
      const { res } = await fetchJson("/api/growth/creator/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Âge et non date : l'horloge de l'appareil peut être fausse.
        body: JSON.stringify({
          productId: visit.productId,
          code: visit.code,
          liveId: visit.liveId,
          ageMs: Math.max(0, Date.now() - visit.at),
        }),
      });
      status = res.status;
    } catch {
      return; // hors ligne : plus tard
    }
    // Pas connecté, serveur occupé : on garde l'ouverture pour plus tard.
    if (status === 401 || status === 429 || status >= 500) return;
    // Enregistrée, ou refusée pour de bon (code inconnu, propre lien…).
    write(read().filter((row) => !(sameOrigin(row, visit) && row.at === visit.at)));
  }
}
