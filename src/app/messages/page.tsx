"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, MessageCircle, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirmDialog } from "@/components/use-confirm-dialog";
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
  shop: {
    id: string;
    name: string;
    logoUrl?: string | null;
    ownerUserId?: string | null;
  };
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
  const [filter, setFilter] = useState<"all" | "unread" | "read">("all");
  const { confirm, ConfirmDialog } = useConfirmDialog();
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
      <div className="flex min-h-full flex-1 flex-col px-4 pt-3 md:px-8">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-heading text-[1.75rem] font-extrabold tracking-tight">
            {t("messages.title")}
          </h1>
          <Link
            href="/ai-chat"
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary"
          >
            <Sparkles className="size-3.5" /> IA Chat
          </Link>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Conversations protégées — les urgences restent non lues jusqu’à réponse.
        </p>
        <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
          <MessageCircle className="mb-3 size-9 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{t("messages.guestHint")}</p>
          <Link
            href="/auth/login"
            className="mt-4 inline-flex h-12 items-center justify-center rounded-2xl bg-trust px-6 text-sm font-bold text-white"
          >
            {t("auth.login")}
          </Link>
        </div>
      </div>
    );
  }

  const isUnread = (row: Conversation) =>
    (row.unreadCount ?? 0) > 0 || Boolean(row.urgentPending);
  // Des conversations, pas des messages : même chiffre que l'en-tête et l'app.
  const unreadThreads = conversations.filter(isUnread).length;
  const unreadMessages = unreadThreads;
  const readThreads = conversations.length - unreadThreads;
  const rows =
    filter === "all"
      ? conversations
      : conversations.filter((row) => isUnread(row) === (filter === "unread"));
  const s = (n: number) => (n > 1 ? "s" : "");

  async function remove(id: string) {
    const ok = await confirm({
      title: "Supprimer la conversation ?",
      description: "Elle sera retirée de ta boîte de réception.",
      confirmLabel: "Supprimer",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/conversations/${id}`,
      { method: "DELETE" },
    );
    if (!res.ok) {
      toast.error(data?.error ?? "Suppression impossible");
      return;
    }
    setConversations((list) => list.filter((row) => row.id !== id));
    toast.success("Conversation supprimée");
  }

  return (
    <div className="mx-auto w-full max-w-2xl pt-3 pb-4">
      <div className="px-4 pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="font-heading text-[1.75rem] font-extrabold tracking-tight">{t("messages.title")}</h1>
            {unreadMessages > 0 ? (
              <span className="grid h-6 min-w-6 place-items-center rounded-full bg-primary px-2 text-xs font-extrabold text-primary-foreground">
                {unreadMessages > 9 ? "9+" : unreadMessages}
              </span>
            ) : null}
          </div>
          <Link
            href="/ai-chat"
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary"
          >
            <Sparkles className="size-3.5" /> IA Chat
          </Link>
        </div>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
          {unreadMessages > 0
            ? `${unreadMessages} non lu${s(unreadMessages)} · ${readThreads} lu${s(readThreads)}`
            : conversations.length > 0
              ? `${readThreads} conversation${s(readThreads)} lue${s(readThreads)}`
              : "Conversations protégées — les urgences restent non lues jusqu’à réponse."}
        </p>
      </div>

      <DeliveryChatThreads
        threads={threads}
        limit={conversations.length ? 3 : undefined}
        className="mb-3 [&_a]:rounded-2xl [&_a]:border [&_a]:bg-card [&_a]:p-2.5 [&_ul]:space-y-2.5 [&_ul]:px-4"
      />
      {conversations.length > 0 ? (
        <div className="mb-3.5 grid grid-cols-3 gap-2 px-4">
          {(
            [
              ["all", "Tous", conversations.length],
              ["unread", "Non lus", unreadThreads],
              ["read", "Lus", readThreads],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cn(
                "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl border px-2 py-1.5",
                filter === id ? "border-trust/45 bg-trust/15" : "border-border bg-card",
              )}
            >
              <span className={cn("text-[13px] font-bold", filter !== id && "text-muted-foreground")}>
                {label}
              </span>
              <span className={cn("text-[11px] font-bold", filter === id ? "text-trust" : "text-muted-foreground")}>
                {count}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {conversations.length === 0 ? (
        threads.length ? null : (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {t("messages.empty")}
          </p>
        )
      ) : rows.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          {filter === "unread" ? "Aucun message non lu." : "Aucune conversation lue."}
        </p>
      ) : (
        <ul className="space-y-2.5 px-4">
          {rows.map((c) => {
            const last = c.messages[0];
            const title =
              c.buyer.id === session.user.id ? c.shop.name : c.buyer.name;
            const urgent = Boolean(c.urgentPending);
            const unread = (c.unreadCount ?? 0) > 0;
            const canDelete =
              c.buyer.id === session.user.id ||
              c.shop.ownerUserId === session.user.id;
            return (
              <li
                key={c.id}
                className={cn(
                  "flex items-center gap-1 rounded-2xl border border-transparent bg-card p-2.5",
                  urgent && "border-amber-500/35 bg-amber-500/10",
                  unread && !urgent && "border-primary/35",
                )}
              >
                <Link
                  href={`/messages/${c.id}`}
                  className="flex min-w-0 flex-1 gap-2.5"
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
                      <div className="grid size-[52px] place-items-center overflow-hidden rounded-full bg-gradient-to-br from-primary to-violet-500 text-sm font-bold">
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
                    {unread && !urgent ? (
                      <span className="absolute -top-1.5 -right-1.5 grid h-6 min-w-6 place-items-center rounded-full border-[2.5px] border-background bg-[#FF2D55] px-1 text-[11px] font-black text-white">
                        {(c.unreadCount ?? 0) > 99 ? "99+" : c.unreadCount}
                      </span>
                    ) : null}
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
                          <span className="grid min-w-[22px] place-items-center rounded-full bg-[#FF2D55] px-1.5 py-0.5 text-[11px] font-black text-white">
                            {(c.unreadCount ?? 0) > 99
                              ? "99+"
                              : c.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                    {c.wantedRequest && (
                      <p className="truncate text-xs font-bold text-trust">
                        Je cherche · {c.wantedRequest.title}
                      </p>
                    )}
                    {c.product && (
                      <p className="truncate text-xs font-bold text-trust">
                        {c.product.title}
                      </p>
                    )}
                    <p
                      className={cn(
                        "break-words text-xs",
                        urgent
                          ? "font-semibold text-amber-700 dark:text-amber-300"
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
                {canDelete ? (
                  <button
                    type="button"
                    onClick={() => void remove(c.id)}
                    aria-label="Supprimer la conversation"
                    className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog />
    </div>
  );
}
