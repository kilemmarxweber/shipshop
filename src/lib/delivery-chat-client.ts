"use client";

/**
 * Discussion d'une livraison, côté navigateur : l'acheteur et le livreur
 * s'écrivent ; la société du livreur lit sans écrire.
 */
import { fetchJson } from "@/lib/fetch-json";

export type ChatRole = "buyer" | "courier" | "company";

export type DeliveryChatMessage = {
  id: string;
  body: string;
  from: "buyer" | "courier";
  mine: boolean;
  readAt: string | null;
  createdAt: string;
};

export type DeliveryChat = {
  role: ChatRole;
  /** Change à chaque nouveau message, lecture ou fermeture de la course. */
  version: string;
  canWrite: boolean;
  open: boolean;
  order: { id: string; title: string; image: string | null };
  buyer: { name: string; image: string | null };
  courier: {
    name: string | null;
    image: string | null;
    inApp: boolean;
    phone: string | null;
  } | null;
  messages: DeliveryChatMessage[];
};

export type DeliveryChatThread = {
  orderId: string;
  role: ChatRole;
  title: string;
  image: string | null;
  name: string;
  last: { body: string; from: "buyer" | "courier"; createdAt: string } | null;
  unread: number;
  open: boolean;
};

async function read<T>(url: string, init?: RequestInit): Promise<T> {
  const { res, data } = await fetchJson<T & { error?: string }>(url, { cache: "no-store", ...init });
  if (!res.ok || !data) {
    throw new Error(data?.error ?? "Pas de connexion. Réessayez dans un instant.");
  }
  return data;
}

export const loadDeliveryChat = (orderId: string) =>
  read<DeliveryChat>(`/api/orders/${encodeURIComponent(orderId)}/chat`);

/**
 * Écoute : avec `version`, le serveur garde la requête (25 s au plus) et
 * répond dès qu'un message arrive ou est lu ; sinon `{ unchanged: true }`.
 */
export const waitDeliveryChat = (orderId: string, version: string | null, signal: AbortSignal) =>
  read<DeliveryChat | { unchanged: true; version: string; retryMs?: number }>(
    `/api/orders/${encodeURIComponent(orderId)}/chat${version ? `?wait=${encodeURIComponent(version)}` : ""}`,
    { signal },
  );

/** Pause interrompue dès que l'écoute s'arrête. */
export function pauseFor(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

export const sendDeliveryMessage = (orderId: string, body: string) =>
  read<{ message: DeliveryChatMessage }>(`/api/orders/${encodeURIComponent(orderId)}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });

export const loadDeliveryChats = () =>
  read<{ threads: DeliveryChatThread[]; unread: number }>("/api/delivery-chats");

/**
 * Lien WhatsApp vers le numéro du livreur. WhatsApp ne laisse pas un site
 * lancer un appel : la discussion s'ouvre, l'appel y est à un clic.
 */
export function whatsappHref(phone: string, text?: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function chatIntro(title: string) {
  return `Bonjour, je vous écris au sujet de ma commande Kuetu Shop « ${title} ».`;
}
