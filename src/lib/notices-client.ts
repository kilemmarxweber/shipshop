export type NoticeCategory =
  | "messages"
  | "orders"
  | "delivery"
  | "shops"
  | "promotions"
  | "sponsored"
  | "recommendations"
  | "shopstreak"
  | "security";

export type AppNotice = {
  id: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt?: string;
  category?: NoticeCategory | string | null;
  /** Rappel de commande en cours : ni supprimable ni « lu ». */
  pinned?: boolean;
};

const GAP_MS = 15_000;
const listeners = new Set<(notices: AppNotice[]) => void>();
const metaListeners = new Set<() => void>();

let timer: number | null = null;
let inflight = false;
let lastAt = 0;

/** État partagé : 1re page rafraîchie + pages suivantes chargées à la demande. */
let current: AppNotice[] = [];
let older: AppNotice[] = [];
let unreadTotal = 0;
let nextCursor: string | null = null;
let loadingMore = false;

function all() {
  const ids = new Set(current.map((n) => n.id));
  return [...current, ...older.filter((n) => !ids.has(n.id))];
}

let metaSnap = { unread: 0, hasMore: false, loadingMore: false };

function emit() {
  if (
    metaSnap.unread !== unreadTotal ||
    metaSnap.hasMore !== (nextCursor != null) ||
    metaSnap.loadingMore !== loadingMore
  ) {
    metaSnap = { unread: unreadTotal, hasMore: nextCursor != null, loadingMore };
  }
  const list = all();
  for (const listener of listeners) listener(list);
  for (const listener of metaListeners) listener();
}

type Page = { notices?: AppNotice[]; unread?: number; nextCursor?: string | null };

async function pull(force = false) {
  if (typeof window === "undefined" || listeners.size === 0) return;
  const now = Date.now();
  if (inflight || (!force && now - lastAt < GAP_MS)) return;
  inflight = true;
  lastAt = now;
  try {
    const res = await fetch("/api/notices", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as Page;
    current = json.notices ?? [];
    unreadTotal = json.unread ?? current.filter((n) => !n.readAt && !n.pinned).length;
    if (!older.length) nextCursor = json.nextCursor ?? null;
    emit();
  } catch {
    /* réseau */
  } finally {
    inflight = false;
  }
}

/** Un seul poll partagé, même si le composant se remonte en boucle. */
export function subscribeNotices(listener: (notices: AppNotice[]) => void) {
  listeners.add(listener);
  if (lastAt) listener(all());
  if (timer == null) {
    void pull();
    timer = window.setInterval(() => {
      if (!document.hidden) void pull();
    }, GAP_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer != null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

export function refreshNotices() {
  return pull(true);
}

/** Non lues côté serveur (toutes pages), pour la pastille. */
export function noticesMeta() {
  return metaSnap;
}

export function subscribeNoticesMeta(listener: () => void) {
  metaListeners.add(listener);
  return () => {
    metaListeners.delete(listener);
  };
}

function post(method: "POST" | "DELETE", body: unknown) {
  return fetch("/api/notices", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}

function patchLocal(fn: (n: AppNotice) => AppNotice | null) {
  const map = (list: AppNotice[]) =>
    list.map(fn).filter((n): n is AppNotice => n != null);
  current = map(current);
  older = map(older);
}

export async function markNoticesRead(ids: string[]) {
  const target = new Set(ids);
  let dropped = 0;
  const at = new Date().toISOString();
  patchLocal((n) => {
    if (!target.has(n.id) || n.readAt || n.pinned) return n;
    dropped += 1;
    return { ...n, readAt: at };
  });
  unreadTotal = Math.max(0, unreadTotal - dropped);
  emit();
  await post("POST", { ids });
}

export async function markAllNoticesRead() {
  const at = new Date().toISOString();
  patchLocal((n) => (n.readAt || n.pinned ? n : { ...n, readAt: at }));
  unreadTotal = 0;
  emit();
  await post("POST", { all: true });
}

export async function deleteNotices(ids: string[]) {
  const target = new Set(ids);
  let dropped = 0;
  patchLocal((n) => {
    if (!target.has(n.id) || n.pinned) return n;
    if (!n.readAt) dropped += 1;
    return null;
  });
  unreadTotal = Math.max(0, unreadTotal - dropped);
  emit();
  await post("DELETE", { ids });
}

export async function loadMoreNotices() {
  if (!nextCursor || loadingMore) return;
  loadingMore = true;
  emit();
  try {
    const res = await fetch(`/api/notices?cursor=${encodeURIComponent(nextCursor)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as Page;
      older = [...older, ...(json.notices ?? [])];
      nextCursor = json.nextCursor ?? null;
    }
  } finally {
    loadingMore = false;
    emit();
  }
}
