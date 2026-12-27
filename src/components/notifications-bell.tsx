"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ChevronRight,
  Flame,
  Loader2,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Package,
  Radio,
  Settings2,
  ShieldAlert,
  Sparkles,
  Store,
  Tag,
  Truck,
  X,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import {
  deleteNotices,
  loadMoreNotices,
  markAllNoticesRead,
  markNoticesRead,
  noticesMeta,
  subscribeNotices,
  subscribeNoticesMeta,
  type AppNotice,
} from "@/lib/notices-client";
import { notifyInboxSeen } from "@/lib/inbox-events";
import {
  conversationIsUnread,
  useInboxUnread,
  type InboxComment,
  type InboxConversation,
} from "@/hooks/use-inbox-unread";
import { useI18n } from "@/components/i18n-provider";
import { intlLocaleFromUserLocale } from "@/lib/user-locale";
import { cn } from "@/lib/utils";
import { DeliveryChatThreads } from "@/components/delivery-chat-threads";
import { loadDeliveryChats, type DeliveryChatThread } from "@/lib/delivery-chat-client";
import { usePartnerAccount } from "@/lib/use-work-account";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ShopBrand } from "@/components/shop-brand";

type Props = {
  unreadMessages: number;
  unreadComments: number;
  urgentCount: number;
  conversations: InboxConversation[];
  comments: InboxComment[];
  userId?: string;
};

type Tab = "messages" | "alerts" | "comments";
type AlertFilter = "all" | "unread" | "orders" | "messages" | "shops" | "promotions" | "reco" | "security";

const FILTER_CATEGORIES: Record<Exclude<AlertFilter, "all" | "unread">, string[]> = {
  orders: ["orders", "delivery"],
  messages: ["messages"],
  shops: ["shops"],
  promotions: ["promotions", "sponsored"],
  reco: ["recommendations", "shopstreak"],
  security: ["security"],
};

function previewTitle(c: InboxConversation, myId: string | undefined) {
  if (!myId) return c.shop.name;
  return c.buyer.id === myId ? c.shop.name : c.buyer.name;
}

function noticeVisual(n: AppNotice) {
  if (n.href?.startsWith("/live")) return { Icon: Radio, tone: "bg-rose-500/15 text-rose-500" };
  switch (n.category) {
    case "delivery":
      return { Icon: Truck, tone: "bg-trust/15 text-trust" };
    case "orders":
      return { Icon: Package, tone: "bg-trust/15 text-trust" };
    case "messages":
      return { Icon: MessageCircle, tone: "bg-primary/15 text-primary" };
    case "shops":
      return { Icon: Store, tone: "bg-sky-500/15 text-sky-500" };
    case "promotions":
      return { Icon: Tag, tone: "bg-amber-500/15 text-amber-500" };
    case "sponsored":
      return { Icon: Megaphone, tone: "bg-amber-500/15 text-amber-500" };
    case "recommendations":
      return { Icon: Sparkles, tone: "bg-violet-500/15 text-violet-500" };
    case "shopstreak":
      return { Icon: Flame, tone: "bg-orange-500/15 text-orange-500" };
    case "security":
      return { Icon: ShieldAlert, tone: "bg-red-500/15 text-red-500" };
    default:
      return { Icon: Bell, tone: "bg-muted text-muted-foreground" };
  }
}

function relativeTime(iso: string | undefined, intlLocale: string) {
  if (!iso) return null;
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(intlLocale, { numeric: "auto", style: "short" });
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 7 * 86_400) return rtf.format(Math.round(diff / 86_400), "day");
  return new Date(iso).toLocaleDateString(intlLocale, { day: "numeric", month: "short" });
}

function count(n: number) {
  return n > 99 ? "99+" : String(n);
}

const NO_META = { unread: 0, hasMore: false, loadingMore: false };

export function NotificationsBell({
  unreadMessages,
  unreadComments,
  urgentCount,
  conversations,
  comments,
  userId,
}: Props) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const intlLocale = intlLocaleFromUserLocale(locale);
  const [notices, setNotices] = useState<AppNotice[]>([]);
  const meta = useSyncExternalStore(subscribeNoticesMeta, noticesMeta, () => NO_META);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("messages");
  const [messageFilter, setMessageFilter] = useState<"all" | "unread">("all");
  const [alertFilter, setAlertFilter] = useState<AlertFilter>("all");
  // Société de livraison : messages et alertes, pas de commentaires de produits.
  const partner = usePartnerAccount();
  const [threads, setThreads] = useState<DeliveryChatThread[]>([]);

  useEffect(() => {
    if (!open || !userId) return;
    loadDeliveryChats()
      .then((data) => setThreads(data.threads))
      .catch(() => undefined);
  }, [open, userId]);

  useEffect(() => {
    if (!userId) return;
    return subscribeNotices(setNotices);
  }, [userId]);

  const unreadNotices = meta.unread;
  const combined = unreadMessages + unreadComments + unreadNotices;
  const hasBadge = urgentCount > 0 || combined > 0;

  const visibleConversations = useMemo(
    () =>
      messageFilter === "unread" ? conversations.filter(conversationIsUnread) : conversations,
    [conversations, messageFilter],
  );

  const pinned = notices.filter((n) => n.pinned);
  const stored = notices.filter((n) => !n.pinned);
  const filteredAlerts = useMemo(() => {
    if (alertFilter === "all") return stored;
    if (alertFilter === "unread") return stored.filter((n) => !n.readAt);
    const cats = FILTER_CATEGORIES[alertFilter];
    return stored.filter((n) => cats.includes(String(n.category ?? "")));
  }, [stored, alertFilter]);

  const filters: { key: AlertFilter; label: string }[] = [
    { key: "all", label: t("notifications.all") },
    { key: "unread", label: `${t("notifications.unread")}${unreadNotices ? ` · ${count(unreadNotices)}` : ""}` },
    { key: "orders", label: t("notifications.catOrders") },
    { key: "messages", label: t("notifications.catMessages") },
    { key: "shops", label: t("notifications.catShops") },
    { key: "promotions", label: t("notifications.catPromotions") },
    { key: "reco", label: t("notifications.catReco") },
    { key: "security", label: t("notifications.catSecurity") },
  ];

  async function openCommentsTab() {
    setTab("comments");
    const unreadIds = comments.filter((c) => c.unread).map((c) => c.id);
    if (!unreadIds.length) return;
    notifyInboxSeen({ commentIds: unreadIds });
    await fetchJson("/api/comments/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commentIds: unreadIds }),
    });
  }

  function openNotice(n: AppNotice) {
    if (!n.readAt && !n.pinned) void markNoticesRead([n.id]);
    setOpen(false);
    if (n.href) router.push(n.href);
  }

  const allTabs: { key: Tab; label: string; Icon: typeof Bell; unread: number }[] = [
    { key: "messages", label: t("notifications.tabMessages"), Icon: MessagesSquare, unread: unreadMessages },
    { key: "alerts", label: t("notifications.tabAlerts"), Icon: Bell, unread: unreadNotices },
    { key: "comments", label: t("notifications.tabComments"), Icon: MessageCircle, unread: unreadComments },
  ];
  const tabs = allTabs.filter((row) => !(partner && row.key === "comments"));

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        type="button"
        className="relative grid size-9 place-items-center rounded-full border border-border bg-muted/50 text-foreground transition active:scale-95"
        aria-label={
          combined > 0 ? `${t("nav.notifications")} (${combined})` : t("nav.notifications")
        }
      >
        <Bell className="size-4" />
        {hasBadge && (
          <span
            key={urgentCount > 0 ? "urgent" : combined}
            className={cn(
              "absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold shadow animate-in zoom-in-50 duration-300",
              urgentCount > 0 ? "bg-amber-500 text-black" : "bg-primary text-white",
            )}
          >
            {urgentCount > 0 ? <AlertTriangle className="size-2.5" /> : combined > 9 ? "9+" : combined}
          </span>
        )}
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="gap-3 border-b border-border px-4 pb-3 pt-4 text-left">
          <div className="flex items-center gap-2 pr-8">
            <SheetTitle className="font-heading text-xl font-extrabold">
              {t("notifications.title")}
            </SheetTitle>
            {combined > 0 && (
              <span className="grid h-6 min-w-6 place-items-center rounded-full bg-primary px-2 text-xs font-extrabold text-primary-foreground">
                {combined > 9 ? "9+" : combined}
              </span>
            )}
            <Link
              href="/notifications/settings"
              onClick={() => setOpen(false)}
              className="ml-auto grid size-9 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
              aria-label={t("notifications.settings")}
              title={t("notifications.settings")}
            >
              <Settings2 className="size-4.5" />
            </Link>
          </div>
          <div className={cn("grid gap-2", partner ? "grid-cols-2" : "grid-cols-3")} role="tablist">
            {tabs.map(({ key, label, Icon, unread }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => (key === "comments" ? void openCommentsTab() : setTab(key))}
                className={cn(
                  "flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-xs font-bold transition active:scale-[0.97]",
                  tab === key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground hover:bg-muted/60",
                )}
              >
                <Icon className="size-4.5" />
                <span className="leading-tight">
                  {label}
                  {unread > 0 ? ` · ${count(unread)}` : ""}
                </span>
              </button>
            ))}
          </div>
          {tab === "messages" && conversations.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {(["all", "unread"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMessageFilter(key)}
                  aria-pressed={messageFilter === key}
                  className={cn(
                    "h-9 cursor-pointer rounded-xl border text-xs font-bold transition",
                    messageFilter === key
                      ? "border-trust/45 bg-trust/15 text-foreground"
                      : "border-border text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {key === "all"
                    ? `${t("notifications.all")} · ${count(conversations.length)}`
                    : `${t("notifications.unread")} · ${count(unreadMessages)}`}
                </button>
              ))}
            </div>
          )}
          {tab === "alerts" && (
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
              {filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setAlertFilter(f.key)}
                  aria-pressed={alertFilter === f.key}
                  className={cn(
                    "h-8 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-semibold transition",
                    alertFilter === f.key
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "messages" ? (
            conversations.length === 0 ? (
              threads.length ? (
                // Livreur ou société : leurs messages sont ceux des livraisons.
                <DeliveryChatThreads threads={threads} onOpen={() => setOpen(false)} />
              ) : (
                <Empty text={t("notifications.empty")} />
              )
            ) : visibleConversations.length === 0 ? (
              <Empty text={t("notifications.unreadEmpty")} />
            ) : (
              <ul className="space-y-2 p-3">
                {visibleConversations.map((c) => (
                  <ConversationRow
                    key={c.id}
                    c={c}
                    userId={userId}
                    intlLocale={intlLocale}
                    urgentLabel={t("messages.urgent")}
                    noPreview={t("notifications.noPreview")}
                    onOpen={() => {
                      notifyInboxSeen({ conversationId: c.id });
                      setOpen(false);
                      router.push(`/messages/${c.id}`);
                    }}
                  />
                ))}
              </ul>
            )
          ) : tab === "alerts" ? (
            <div className="p-3">
              {pinned.length > 0 && alertFilter === "all" && (
                <section className="mb-3">
                  <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    {t("notifications.inProgress")}
                  </h3>
                  <ul className="space-y-2">
                    {pinned.map((n) => (
                      <NoticeRow key={n.id} n={n} intlLocale={intlLocale} onOpen={() => openNotice(n)} />
                    ))}
                  </ul>
                </section>
              )}
              {unreadNotices > 0 && (
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => void markAllNoticesRead()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold text-primary transition hover:bg-primary/10"
                  >
                    <CheckCheck className="size-3.5" />
                    {t("notifications.markAllRead")}
                  </button>
                </div>
              )}
              {filteredAlerts.length === 0 ? (
                pinned.length > 0 && alertFilter === "all" ? null : (
                  <Empty
                    text={
                      alertFilter === "unread"
                        ? t("notifications.unreadEmpty")
                        : t("notifications.alertsEmpty")
                    }
                  />
                )
              ) : (
                <ul className="space-y-2">
                  {filteredAlerts.map((n) => (
                    <NoticeRow
                      key={n.id}
                      n={n}
                      intlLocale={intlLocale}
                      onOpen={() => openNotice(n)}
                      onDelete={() =>
                        void askConfirm({
                          title: `${t("notifications.remove")} ?`,
                          description: n.title,
                          confirmLabel: t("notifications.remove"),
                          cancelLabel: t("common.back"),
                        }).then((sure) => {
                          if (sure) void deleteNotices([n.id]);
                        })
                      }
                      deleteLabel={t("notifications.remove")}
                    />
                  ))}
                </ul>
              )}
              {meta.hasMore && (
                <button
                  type="button"
                  onClick={() => void loadMoreNotices()}
                  disabled={meta.loadingMore}
                  className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border text-xs font-bold text-muted-foreground transition hover:bg-muted/50"
                >
                  {meta.loadingMore ? <Loader2 className="size-4 animate-spin" /> : t("notifications.loadMore")}
                </button>
              )}
            </div>
          ) : comments.length === 0 ? (
            <Empty text={t("notifications.commentsEmpty")} />
          ) : (
            <ul className="space-y-2 p-3">
              {comments.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full cursor-pointer items-start gap-3 rounded-2xl bg-muted/40 p-2.5 text-left transition hover:bg-muted/70",
                      c.unread && "ring-1 ring-primary/35",
                    )}
                    onClick={() => {
                      if (c.unread) {
                        notifyInboxSeen({ commentIds: [c.id] });
                        void fetchJson("/api/comments/read", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ commentIds: [c.id] }),
                        });
                      }
                      setOpen(false);
                      router.push(`/product/${c.product.id}?comments=1`);
                    }}
                  >
                    <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-primary text-sm font-bold text-primary-foreground">
                      {c.user.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.user.image} alt="" className="size-full object-cover" />
                      ) : (
                        c.user.name.slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm", c.unread ? "font-extrabold" : "font-semibold")}>
                        {c.user.name} · {c.product.title}
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 line-clamp-2 text-xs",
                          c.unread ? "font-semibold text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {c.body}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground/60" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-border p-3">
          <Link
            href={tab === "comments" ? "/" : tab === "alerts" ? "/notifications/settings" : "/messages"}
            onClick={() => setOpen(false)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-bold text-primary-foreground transition active:scale-[0.98]"
          >
            {tab === "comments" ? (
              t("feed.tabForYou")
            ) : tab === "alerts" ? (
              <>
                <Settings2 className="size-4" />
                {t("notifications.settings")}
              </>
            ) : (
              <>
                <MessagesSquare className="size-4" />
                {t("notifications.seeAll")}
              </>
            )}
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="px-4 py-12 text-center text-sm text-muted-foreground">{text}</p>;
}

function ConversationRow({
  c,
  userId,
  intlLocale,
  urgentLabel,
  noPreview,
  onOpen,
}: {
  c: InboxConversation;
  userId?: string;
  intlLocale: string;
  urgentLabel: string;
  noPreview: string;
  onOpen: () => void;
}) {
  const last = c.messages[0];
  const title = previewTitle(c, userId);
  const urgent = Boolean(c.urgentPending);
  const unreadCount = c.unreadCount ?? 0;
  const unread = unreadCount > 0;
  const isBuyer = userId === c.buyer.id;
  return (
    <li>
      <button
        type="button"
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 rounded-2xl bg-muted/40 p-2.5 text-left transition hover:bg-muted/70",
          unread && !urgent && "ring-1 ring-primary/35",
          urgent && "bg-amber-500/10 ring-1 ring-amber-500/40",
        )}
        onClick={onOpen}
      >
        <span className="relative shrink-0">
          {isBuyer ? (
            <ShopBrand
              name={c.shop.name}
              logoUrl={c.shop.logoUrl}
              showAt={false}
              avatarClassName="size-11 ring-1 ring-border"
              nameClassName="sr-only"
            />
          ) : (
            <span
              className={cn(
                "grid size-11 place-items-center overflow-hidden rounded-full",
                urgent ? "bg-amber-500/15 text-amber-600" : "bg-primary text-primary-foreground",
              )}
            >
              {c.buyer.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.buyer.image} alt="" className="size-full object-cover" />
              ) : urgent ? (
                <AlertTriangle className="size-4" />
              ) : (
                <span className="text-base font-extrabold">{title.slice(0, 1).toUpperCase()}</span>
              )}
            </span>
          )}
          {unread && (
            <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-background bg-[#FF2D55] px-1 text-[10px] font-black text-white shadow-[0_2px_6px_rgba(255,45,85,0.55)]">
              {count(unreadCount)}
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={cn("truncate text-sm", unread || urgent ? "font-extrabold" : "font-semibold")}>
              {title}
            </span>
            {urgent && (
              <span className="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-black">
                {urgentLabel}
              </span>
            )}
            {last?.createdAt && (
              <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                {relativeTime(last.createdAt, intlLocale)}
              </span>
            )}
          </span>
          {c.product?.title && (
            <span className="block truncate text-xs font-bold text-trust">{c.product.title}</span>
          )}
          <span
            className={cn(
              "mt-0.5 line-clamp-2 text-xs",
              unread ? "font-semibold text-foreground" : "text-muted-foreground",
            )}
          >
            {last?.body || noPreview}
          </span>
        </span>
      </button>
    </li>
  );
}

function NoticeRow({
  n,
  intlLocale,
  onOpen,
  onDelete,
  deleteLabel,
}: {
  n: AppNotice;
  intlLocale: string;
  onOpen: () => void;
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  const { Icon, tone } = noticeVisual(n);
  const unread = !n.readAt && !n.pinned;
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 rounded-2xl bg-muted/40 p-2.5 pr-9 text-left transition hover:bg-muted/70",
          unread && "ring-1 ring-primary/35",
          n.pinned && "bg-trust/5 ring-1 ring-trust/30",
        )}
      >
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", tone)}>
          <Icon className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {unread && <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />}
            <span className={cn("truncate text-sm", unread ? "font-extrabold" : "font-semibold")}>
              {n.title}
            </span>
            {n.category === "sponsored" && (
              <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[9px] font-bold uppercase text-amber-600">
                Sponsorisé
              </span>
            )}
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
          {!n.pinned && n.createdAt && (
            <span className="mt-1 block text-[10px] text-muted-foreground/80">
              {relativeTime(n.createdAt, intlLocale)}
            </span>
          )}
        </span>
      </button>
      {onDelete && !n.pinned && (
        <button
          type="button"
          onClick={onDelete}
          className="absolute right-1.5 top-1.5 grid size-8 cursor-pointer place-items-center rounded-full text-muted-foreground/70 transition hover:bg-muted hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          aria-label={deleteLabel}
          title={deleteLabel}
        >
          <X className="size-4" />
        </button>
      )}
    </li>
  );
}

/** Variante autonome (si besoin hors shell). */
export function NotificationsBellConnected() {
  const { data: session } = authClient.useSession();
  const inbox = useInboxUnread(session?.user?.id);

  if (!session?.user?.id) {
    return (
      <Link
        href="/auth/login"
        className="relative grid size-9 place-items-center rounded-full border border-border bg-muted/50 text-foreground"
        aria-label="Notifications"
      >
        <Bell className="size-4" />
      </Link>
    );
  }

  return (
    <NotificationsBell
      userId={session.user.id}
      unreadMessages={inbox.unreadMessages}
      unreadComments={inbox.unreadComments}
      urgentCount={inbox.urgentCount}
      conversations={inbox.conversations}
      comments={inbox.comments}
    />
  );
}
