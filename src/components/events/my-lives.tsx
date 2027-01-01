"use client";

import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { useEffect, useState } from "react";

export type MyLives = {
  events: {
    id: string;
    title: string;
    imageUrl: string | null;
    organizerName: string;
    startsAt: string;
    state: "CANCELLED" | "SOON" | "LIVE" | "ENDED" | "REPLAY";
  }[];
  passes: { kind: "DAY" | "MONTH"; endsAt: string }[];
};

export function useMyLives() {
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id ?? null;
  // La réponse garde son compte : après un changement de compte, elle est ignorée.
  const [result, setResult] = useState<{ userId: string; data: MyLives | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchJson<MyLives>("/api/events/mine")
      .then(({ res, data }) => {
        if (alive) setResult({ userId, data: res.ok && data ? data : null });
      })
      .catch(() => alive && setResult({ userId, data: null }));
    return () => {
      alive = false;
    };
  }, [userId]);

  const current = result && result.userId === userId ? result : null;
  return { userId, data: current?.data ?? null, failed: Boolean(current && !current.data) };
}

/** Raccourci de l'onglet Abonnements, seulement quand quelque chose est payé. */
export function MyLivesChip({ className }: { className?: string }) {
  const { data } = useMyLives();
  if (!data || (!data.events.length && !data.passes.length)) return null;
  const live = data.events.some((event) => event.state === "LIVE");
  return (
    <Link
      href="/events/mine"
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground",
        className,
      )}
    >
      <span className={cn("size-2 rounded-full", live ? "animate-pulse bg-red-600" : "bg-primary")} />
      Mes directs{data.events.length ? ` · ${data.events.length}` : ""}
    </Link>
  );
}
