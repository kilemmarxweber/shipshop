"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, Shield } from "lucide-react";
import { DeliveryChatThreads } from "@/components/delivery-chat-threads";
import { ShopBrand } from "@/components/shop-brand";
import { loadDeliveryChats, type DeliveryChatThread } from "@/lib/delivery-chat-client";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { useI18n } from "@/components/i18n-provider";
import { ListSkeleton } from "@/components/motion/skeleton";
import { intlLocaleFromUserLocale } from "@/lib/user-locale";

type Conversation = {
  id: string;
  updatedAt: string;
  urgentPending?: boolean;
  unreadCount?: number;
  shop: { id: string; name: string; logoUrl?: string | null };
  product: { id: string; title: string; images: string[] } | null;
  wantedRequest?: { id: string; title: string } | null;
  buyer: { id: string; name: string; image?: string | null };
  messages: {
    body: string;
    createdAt: string;
    senderId: string;
    isUrgent?: boolean;
    requiresAck?: boolean;
  }[];
};

export default function MessagesPage() {
  const { data: session, isPending } = authClient.useSession();
  const { t, locale } = useI18n();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  // Discussions de livraison : acheteur, livreur ou société du livreur.
  const [threads, setThreads] = useState<DeliveryChatThread[]>([]);

  useEffect(() => {
    if (!session) return;
    loadDeliveryChats()
      .then((data) => setThreads(data.threads))
      .catch(() => undefined);
  }, [session]);

  useEffect(() => {
    if (isPending) return;
    if (!session) {
      setLoading(false);
      return;
    }
    fetchJson<{ conversations?: Conversation[] }>("/api/conversations")
      .then(({ data }) => {
        const list = data?.conversations ?? [];
        list.sort((a, b) => {
          const au = a.urgentPending ? 2 : (a.unreadCount ?? 0) > 0 ? 1 : 0;
          const bu = b.urgentPending ? 2 : (b.unreadCount ?? 0) > 0 ? 1 : 0;
          if (au !== bu) return bu - au;
          return (
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          );
        });
        setConversations(list);
      })
      .finally(() => setLoading(false));
  }, [session, isPending]);

  if (isPending || loading) {
    return <ListSkeleton rows={7} className="px-4 pt-5" />;
  }

  if (!session) {
    return (
      <div className="flex min-h-full flex-1 flex-col items-center justify-center px-5 py-16 text-center">
        <p className="text-muted-foreground">{t("messages.guestHint")}</p>
        <Link
          href="/auth/login"
          className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          {t("auth.login")}
        </Link>
      </div>
    );
  }

  return (
    <div className="pt-3">
      <div className="border-b border-border px-4 pb-3">
        <h1 className="font-heading text-lg font-bold">{t("messages.title")}</h1>
        <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
          <Shield className="size-3 text-trust" />
          Conversations protégées — les urgences restent non lues jusqu&apos;à
          réponse
        </p>
      </div>

      <DeliveryChatThreads threads={threads} />
      {conversations.length === 0 ? (
        threads.length ? null : (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {t("messages.empty")}
          </p>
        )
      ) : (
        <ul>
          {conversations.map((c) => {
            const last = c.messages[0];
            const title =
              c.buyer.id === session.user.id ? c.shop.name : c.buyer.name;
            const urgent = Boolean(c.urgentPending);
            const unread = (c.unreadCount ?? 0) > 0;
            return (
              <li key={c.id}>
                <Link
                  href={`/messages/${c.id}`}
                  className={cn(
                    "flex gap-3 border-b border-border px-4 py-3 transition hover:bg-muted/30",
                    urgent && "bg-amber-500/8",
                    unread && !urgent && "bg-primary/5",
                  )}
                >
                  <div className="relative shrink-0">
                    {c.buyer.id === session.user.id ? (
                      <ShopBrand
                        name={c.shop.name}
                        logoUrl={c.shop.logoUrl}
                        showAt={false}
                        avatarClassName="size-11 ring-1 ring-border"
                        nameClassName="sr-only"
                      />
                    ) : (
                      <div className="grid size-11 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-primary to-violet-500 text-sm font-bold">
                        {c.buyer.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.buyer.image}
                            alt=""
                            className="size-full object-cover"
                          />
                        ) : (
                          title.slice(0, 1)
                        )}
                      </div>
                    )}
                    {urgent && (
                      <span className="absolute -right-0.5 -top-0.5 grid size-5 place-items-center rounded-full bg-amber-500 text-black shadow">
                        <AlertTriangle className="size-3" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 text-sm",
                          unread ? "font-bold" : "font-semibold",
                        )}
                      >
                        <span className="truncate">{title}</span>
                        {urgent && (
                          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-400">
                            {t("messages.urgent")}
                          </span>
                        )}
                      </p>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {last && (
                          <span className="text-[10px] text-muted-foreground">
                            {new Date(last.createdAt).toLocaleTimeString(
                              intlLocaleFromUserLocale(locale),
                              {
                                hour: "2-digit",
                                minute: "2-digit",
                              },
                            )}
                          </span>
                        )}
                        {unread && (
                          <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1 py-0.5 text-[10px] font-bold text-white">
                            {(c.unreadCount ?? 0) > 9
                              ? "9+"
                              : c.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                    {c.wantedRequest && (
                      <p className="truncate text-[10px] text-primary">
                        Je cherche · {c.wantedRequest.title}
                      </p>
                    )}
                    {c.product && (
                      <p className="truncate text-[10px] text-primary">
                        {c.product.title}
                      </p>
                    )}
                    <p
                      className={cn(
                        "break-words text-xs",
                        urgent
                          ? "font-semibold text-amber-300"
                          : unread
                            ? "font-medium text-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      {urgent ? "⚠ " : ""}
                      <span className="line-clamp-2">
                        {last?.body ?? "Nouvelle conversation"}
                      </span>
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
