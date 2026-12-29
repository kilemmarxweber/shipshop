"use client";

/** Validité d'un code envoyé. L'échéance survit à la fermeture d'une fiche. */
import { useEffect, useState, useSyncExternalStore } from "react";

export type CodeKey = "password-reset" | "email-claim" | "contact-change" | "pin";

const deadlines = new Map<CodeKey, number>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** `reply` : réponse du serveur à la demande de code. */
export function noteCodeSent(key: CodeKey, reply: unknown) {
  const row = reply as { expiresInSeconds?: number; expiresInMinutes?: number } | null;
  const seconds = row?.expiresInSeconds ?? (row?.expiresInMinutes ?? 0) * 60;
  if (seconds > 0) deadlines.set(key, Date.now() + seconds * 1000);
  else deadlines.delete(key);
  emit();
}

/** Code utilisé : plus rien à décompter. */
export function clearCode(key: CodeKey) {
  deadlines.delete(key);
  emit();
}

export function useCodeCountdown(key: CodeKey) {
  const endsAt = useSyncExternalStore(
    subscribe,
    () => deadlines.get(key) ?? 0,
    () => 0,
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [endsAt]);
  const left = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : 0;
  return {
    active: endsAt > 0,
    expired: endsAt > 0 && left === 0,
    time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
  };
}
