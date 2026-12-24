"use client";

/** Discussions de livraison (acheteur, livreur, société du livreur). */
import { ProfileAvatar } from "@/components/profile/settings-ui";
import type { DeliveryChatThread } from "@/lib/delivery-chat-client";
import { cn } from "@/lib/utils";
import { Bike } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

function timeText(iso: string | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (new Date().toDateString() === date.toDateString()) {
    return date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function DeliveryChatThreads({
  threads,
  onOpen,
  className,
  limit,
}: {
  threads: DeliveryChatThread[];
  /** Ex. fermer le panneau des notifications. */
  onOpen?: () => void;
  className?: string;
  /** Nombre montré avant « Voir les N discussions » (tout par défaut). */
  limit?: number;
}) {
  const [all, setAll] = useState(false);
  const shown = limit && !all ? threads.slice(0, limit) : threads;
  if (!threads.length) return null;
  return (
    <section className={className} aria-labelledby="delivery-chats-title">
      <h2
        id="delivery-chats-title"
        className="px-4 pt-3 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase"
      >
        Livraisons
      </h2>
      <ul>
        {shown.map((row) => {
          const unread = row.unread > 0;
          const mine =
            row.last && row.role !== "company" && (row.role === "buyer") === (row.last.from === "buyer");
          return (
            <li key={row.orderId}>
              <Link
                href={`/orders/${row.orderId}/chat`}
                onClick={onOpen}
                className={cn(
                  "flex gap-3 border-b border-border px-4 py-3 no-underline transition hover:bg-muted/30",
                  unread && "bg-primary/5",
                )}
              >
                <span className="relative shrink-0">
                  <ProfileAvatar name={row.title} image={row.image} className="size-11 text-base" />
                  <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-trust text-white ring-2 ring-background">
                    <Bike aria-hidden className="size-3" />
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-extrabold" : "font-bold")}>
                      {row.name}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {timeText(row.last?.createdAt)}
                    </span>
                    {unread ? (
                      <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-extrabold text-primary-foreground">
                        {row.unread > 99 ? "99+" : row.unread}
                      </span>
                    ) : null}
                  </span>
                  <span className="block truncate text-xs font-bold text-trust">
                    {row.role === "company" ? `Lecture seule · ${row.title}` : row.title}
                  </span>
                  <span
                    className={cn(
                      "line-clamp-2 text-[13px] leading-[18px]",
                      unread ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {row.last ? `${mine ? "Vous : " : ""}${row.last.body}` : "Discussion de livraison"}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {limit && threads.length > limit ? (
        <button
          type="button"
          onClick={() => setAll((value) => !value)}
          className="min-h-9 cursor-pointer px-4 text-[13px] font-extrabold text-trust"
        >
          {all ? "Voir moins" : `Voir les ${threads.length} discussions`}
        </button>
      ) : null}
    </section>
  );
}
