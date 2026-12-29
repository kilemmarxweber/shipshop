/**
 * Gestion des utilisateurs d'une boutique (vendeurs, clients, livreurs,
 * partenaires) et espace partenaire. Les droits sont vérifiés par le serveur ;
 * le site n'affiche que ce qu'il renvoie.
 */
import type { VehicleType } from "@/lib/delivery/vehicle";
import { fetchJson } from "@/lib/fetch-json";

export type PeopleCategory = "sellers" | "customers" | "couriers" | "partners";
export type PeopleStatus = "all" | "active" | "suspended";
export type JoinedRange = "all" | "7d" | "30d" | "90d" | "365d";
export type CourierKind = "independent" | "partner" | "shop";
export type CourierFilter = "all" | CourierKind | "unavailable";
export type PartnerStatus = "active" | "suspended" | "ended";
export type PartnerAction = "suspend" | "reactivate" | "end";

export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

export type ActivityStats = {
  total: number;
  completed: number;
  ongoing: number;
  cancelled: number;
  failed: number;
  incidents: number;
  successRate: number | null;
  avgDeliveryMin: number | null;
};

export type Summary = {
  shop: { id: string; name: string; logoUrl: string | null };
  canManageCouriers: boolean;
  counts: Record<PeopleCategory, { total: number; active: number; suspended: number }>;
};

export type Seller = {
  id: string;
  name: string;
  image: string | null;
  phone: string | null;
  email: string | null;
  joinedAt: string;
  sellerSince: string;
  suspended: boolean;
  products: number;
  activeProducts: number;
  orders: number;
  lastProductAt: string | null;
  lastOrderAt: string | null;
};

export type Customer = {
  id: string;
  name: string;
  image: string | null;
  phone: string | null;
  email: string | null;
  joinedAt: string;
  suspended: boolean;
  orders: number;
  firstInteractionAt: string;
  lastActivityAt: string;
};

export type CustomerNote = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string } | null;
};

export type CustomerDetail = Omit<Customer, "orders"> & {
  orderCount: number;
  preorders: number;
  spent: { currency: string; cents: number; orders: number }[];
  orders: {
    id: string;
    status: string;
    totalCents: number;
    currency: string;
    quantity: number;
    createdAt: string;
    product: { id: string; title: string; image: string | null };
  }[];
  notes: CustomerNote[];
};

export type Courier = {
  id: string;
  name: string;
  image: string | null;
  phone: string;
  email: string | null;
  kind: CourierKind;
  assignedHere?: boolean;
  available: boolean;
  suspended: boolean;
  hasAccount: boolean;
  zone: string | null;
  zoneId: string | null;
  /** Toutes ses zones, la principale d'abord. */
  zones: Zone[];
  partner: { id: string; name: string; status: PartnerStatus } | null;
  lastSeenAt: string | null;
  joinedAt: string;
  stats: ActivityStats;
};

export type DeliveryRow = {
  id: string;
  status: string;
  commune: string | null;
  createdAt: string;
  deliveredAt: string | null;
  shop: { id: string; name: string };
  product: { title: string; image: string | null };
};

export type CourierDetail = Courier & {
  address: string | null;
  firstName: string | null;
  lastName: string | null;
  postnom: string | null;
  /** Absente dans la vue boutique. */
  place?: Place;
  vehicleTypes: VehicleType[];
  maxWeightGrams: number | null;
  suspendedReason: string | null;
  ongoing: DeliveryRow[];
  history: DeliveryRow[];
  incidents: {
    id: string;
    type: string;
    note: string | null;
    photoUrl: string | null;
    status: string;
    createdAt: string;
  }[];
};

/** Adresse détaillée, pour la modifier ; `lat`/`lng` : position relevée, sinon null. */
export type Place = {
  city: { id: string; name: string } | null;
  commune: string | null;
  quartier: string | null;
  avenue: string | null;
  parcelle: string | null;
  lat: number | null;
  lng: number | null;
};

export type PlaceInput = Partial<
  Record<"cityId" | "commune" | "quartier" | "avenue" | "parcelle", string | null> &
    Record<"lat" | "lng", number | null>
>;

/** Zone de livraison ; `cityId` range les communes par ville. */
export type Zone = { id: string; commune: string; cityId: string };

/** Compte créé pour un livreur : mot de passe provisoire renvoyé une seule fois. */
export type CourierCredentials = { login: string; temporaryPassword: string };

export type Partner = {
  id: string;
  name: string;
  logoUrl: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  coverage: string | null;
  status: PartnerStatus;
  statusReason: string | null;
  suspendedAt: string | null;
  endedAt: string | null;
  joinedAt: string;
  couriers: number;
};

export type PartnerDetail = Omit<Partner, "couriers"> & {
  couriers: Courier[];
  rccm: string | null;
  idnat: string | null;
  vehicleTypes: VehicleType[];
  /** Vue gestion seulement. */
  place?: Place;
  availableCouriers: number;
  members: {
    id: string;
    role: string;
    user: { id: string; name: string; phone: string | null };
  }[];
  activity: ActivityStats;
};

export type ListFilters = {
  q: string;
  status: PeopleStatus;
  joined: JoinedRange;
  kind: CourierFilter;
};

export const NO_FILTERS: ListFilters = { q: "", status: "all", joined: "all", kind: "all" };

export type PartnerInfoInput = Partial<
  Record<"rccm" | "idnat" | "contactName" | "phone" | "email" | "coverage", string | null>
> &
  PlaceInput & { legalName?: string; vehicleTypes?: VehicleType[] };

export type CourierInput = PlaceInput & {
  firstName: string;
  lastName: string;
  postnom: string | null;
  phone: string;
  email: string | null;
  /** Une ou plusieurs zones ; la première est la principale. */
  zoneIds: string[];
  /** Un ou plusieurs moyens de transport ; le premier est le principal. */
  vehicleTypes: VehicleType[];
  maxWeightGrams: number | null;
};

/** Refus du serveur : message lisible, code et corps pour les cas à traiter. */
export class PeopleError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const { res, data } = await fetchJson<Record<string, unknown>>(url, {
    method,
    cache: "no-store",
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (res.ok && data) return data as T;
  const fallback = data
    ? "Action impossible. Réessayez."
    : "Connexion impossible. Vérifiez votre réseau.";
  throw new PeopleError(
    typeof data?.error === "string" ? data.error : fallback,
    typeof data?.code === "string" ? data.code : null,
    data ?? {},
  );
}

const enc = encodeURIComponent;

function listQuery(filters: ListFilters, page: number, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ ...extra, page: String(page), pageSize: "20" });
  for (const [key, value] of Object.entries(filters)) {
    if (value && value !== "all") params.set(key, value);
  }
  return params.toString();
}

export const shopUsersApi = {
  summary: (shopId: string) => call<Summary>(`/api/shop-users/summary?shopId=${enc(shopId)}`),
  list: (kind: PeopleCategory, shopId: string, filters: ListFilters, page: number) =>
    call<Page<Seller | Customer | Courier | Partner>>(
      `/api/shop-users/${kind}?${listQuery(filters, page, { shopId })}`,
    ),
  seller: async (shopId: string, id: string) => {
    const page = await call<Page<Seller>>(`/api/shop-users/sellers?shopId=${enc(shopId)}`);
    const seller = page.items.find((row) => row.id === id);
    if (!seller) throw new PeopleError("Vendeur introuvable", "NOT_FOUND", {});
    return seller;
  },
  customer: async (shopId: string, id: string) =>
    (
      await call<{ customer: CustomerDetail }>(
        `/api/shop-users/customers/${enc(id)}?shopId=${enc(shopId)}`,
      )
    ).customer,
  addNote: (shopId: string, id: string, body: string) =>
    call(`/api/shop-users/customers/${enc(id)}/notes`, "POST", { shopId, body }),
  deleteNote: (shopId: string, id: string, noteId: string) =>
    call(
      `/api/shop-users/customers/${enc(id)}/notes/${enc(noteId)}?shopId=${enc(shopId)}`,
      "DELETE",
    ),
  courier: async (shopId: string, id: string) =>
    (
      await call<{ courier: CourierDetail }>(
        `/api/shop-users/couriers/${enc(id)}?shopId=${enc(shopId)}`,
      )
    ).courier,
  partner: async (shopId: string, id: string) =>
    (
      await call<{ partner: PartnerDetail }>(
        `/api/shop-users/partners/${enc(id)}?shopId=${enc(shopId)}`,
      )
    ).partner,
};

export const partnersApi = {
  list: (filters: ListFilters, page: number) =>
    call<Page<Partner> & { role: "platform" | "partner" | "none" }>(
      `/api/partners?${listQuery(filters, page)}`,
    ),
  create: (input: PartnerInfoInput & { managerPhone?: string }) =>
    call<{ partner: { id: string; name: string } }>("/api/partners", "POST", input),
  detail: (id: string) =>
    call<{
      partner: PartnerDetail;
      zones: Zone[];
      role: "platform" | "partner";
    }>(`/api/partners/${enc(id)}`),
  update: (id: string, input: PartnerInfoInput) =>
    call(`/api/partners/${enc(id)}`, "PATCH", input),
  setStatus: (id: string, action: PartnerAction, reason: string) =>
    call(`/api/partners/${enc(id)}`, "POST", { action, reason: reason.trim() || null }),
  couriers: (id: string, filters: ListFilters, page: number) =>
    call<Page<Courier>>(`/api/partners/${enc(id)}/couriers?${listQuery(filters, page)}`),
  addCourier: (id: string, input: CourierInput & { attachExisting?: boolean }) =>
    call<{ courierId: string; attached: boolean; credentials: CourierCredentials | null }>(
      `/api/partners/${enc(id)}/couriers`,
      "POST",
      input,
    ),
  courier: (id: string, courierId: string) =>
    call<{ courier: CourierDetail; role: "platform" | "partner" }>(
      `/api/partners/${enc(id)}/couriers/${enc(courierId)}`,
    ),
  updateCourier: (
    id: string,
    courierId: string,
    input: Partial<CourierInput> & { isAvailable?: boolean },
  ) => call(`/api/partners/${enc(id)}/couriers/${enc(courierId)}`, "PATCH", input),
  courierAction: (id: string, courierId: string, action: "remove_from_partner" | "release_shop") =>
    call<{ ongoing: number }>(`/api/partners/${enc(id)}/couriers/${enc(courierId)}`, "POST", {
      action,
    }),
  addMember: (id: string, phone: string) =>
    call(`/api/partners/${enc(id)}/members`, "POST", { phone, role: "manager" }),
  removeMember: (id: string, memberId: string) =>
    call(`/api/partners/${enc(id)}/members/${enc(memberId)}`, "DELETE"),
};

// ─── Libellés ───────────────────────────────────────────────────────────────

export const CATEGORIES: PeopleCategory[] = ["sellers", "customers", "couriers", "partners"];

export const CATEGORY_LABEL: Record<PeopleCategory, string> = {
  sellers: "Vendeurs",
  customers: "Clients",
  couriers: "Livreurs",
  partners: "Partenaires",
};

export const KIND_LABEL: Record<CourierKind, string> = {
  independent: "Indépendant",
  partner: "Partenaire",
  shop: "Affecté à une boutique",
};

export const PARTNER_STATUS_LABEL: Record<PartnerStatus, string> = {
  active: "Actif",
  suspended: "Suspendu",
  ended: "Terminé",
};

export const INCIDENT_LABEL: Record<string, string> = {
  CUSTOMER_ABSENT: "Client absent",
  WRONG_ADDRESS: "Mauvaise adresse",
  PACKAGE_DAMAGED: "Colis abîmé",
  VEHICLE: "Problème de véhicule",
  SAFETY: "Sécurité",
  REFUSED: "Colis refusé",
  OTHER: "Autre",
};

/** « 12 déc. 2026 » */
export function formatDay(iso: string | null | undefined) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

/** « il y a 3 j », « à l'instant »… */
export function formatAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "jamais";
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "—";
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `il y a ${days} j` : formatDay(iso);
}

export function plural(count: number, one: string, many: string) {
  return `${count} ${count > 1 ? many : one}`;
}
