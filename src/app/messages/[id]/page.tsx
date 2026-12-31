"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { AlertTriangle, Send, Tag } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { notifyInboxSeen, notifyInboxUpdated } from "@/lib/inbox-events";
import type { IssueReturn } from "@/lib/issue-return";
import { statusWord } from "@/lib/status-words";
import { useI18n } from "@/components/i18n-provider";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { PhotoRow } from "@/components/photo-input";
import { IssueRun, type OpenRun } from "@/components/orders/issue-run";
import { Skeleton } from "@/components/motion/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ShipDealMessageCard,
  type ShipDealSnippet,
} from "@/components/shipdeal/offer-card";
import {
  ShipDealOfferDialog,
  type OfferOptions,
} from "@/components/shipdeal/offer-composer";
import type { ShopKind } from "@/lib/business/shop-words";
import { cn } from "@/lib/utils";

type Message = {
  id: string;
  body: string;
  createdAt: string;
  senderId: string;
  isUrgent?: boolean;
  requiresAck?: boolean;
  kind?: string | null;
  orderIssueId?: string | null;
  sender: { id: string; name: string };
  /** Offre ShipDeal portée par ce message (carte au lieu d'une bulle) */
  shipDeal?: ShipDealSnippet | null;
};

type OpenIssue = {
  id: string;
  orderId: string;
  type: string;
  description: string;
  status: string;
  createdAt: string;
  photos?: string[];
  returnState?: IssueReturn;
};

type Conversation = {
  id: string;
  shop: { id: string; name: string; businessType?: ShopKind | null };
  product: {
    id: string;
    title: string;
    images: string[];
    priceCents?: number | null;
  } | null;
  wantedRequest?: {
    id: string;
    title: string;
    condition: string;
    budgetCents: number;
  } | null;
  buyer: { id: string; name: string };
};

function ChatInner() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const { data: session, isPending } = authClient.useSession();
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [openIssues, setOpenIssues] = useState<OpenIssue[]>([]);
  // Côté vendeur : variantes du produit et accès à la précommande
  const [offerOptions, setOfferOptions] = useState<OfferOptions | null>(null);
  const [offerOpen, setOfferOpen] = useState(false);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [runs, setRuns] = useState<Record<string, OpenRun>>({});
  const [acting, setActing] = useState(false);
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef("");
  const threadRef = useRef<HTMLDivElement>(null);
  // Messages déjà affichés sans animation (historique + nos envois confirmés) :
  // seules les bulles qui arrivent ensuite « entrent » (comme l'app).
  const [settledIds, setSettledIds] = useState<Set<string> | null>(null);

  usePageBack({ fallbackHref: "/messages" });

  async function load() {
    const { res, data } = await fetchJson<{
      conversation?: Conversation;
      messages?: Message[];
      openIssues?: OpenIssue[];
      offerOptions?: OfferOptions | null;
      error?: string;
    }>(`/api/conversations/${id}`);
    if (!res.ok) {
      toast.error(data?.error ?? "Conversation introuvable");
      return;
    }
    setConversation(data?.conversation ?? null);
    const list = data?.messages ?? [];
    setMessages(list);
    setSettledIds((prev) => prev ?? new Set(list.map((m) => m.id)));
    setOpenIssues(data?.openIssues ?? []);
    setOfferOptions(data?.offerOptions ?? null);
    notifyInboxSeen({ conversationId: id });
  }

  useEffect(() => {
    if (isPending) return;
    if (!session) {
      setLoading(false);
      return;
    }
    const key = `${session.user.id}:${id}`;
    // Retour sur la page : le contenu est déjà là, on le rafraîchit sans l'effacer.
    if (loadedFor.current !== key) setLoading(true);
    load().finally(() => {
      loadedFor.current = key;
      setLoading(false);
    });
  }, [session, isPending, id]);

  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  async function send() {
    const text = body.trim();
    if (!text || sending || !session) return;
    const tempId = `temp:${Date.now()}`;
    const optimistic: Message = {
      id: tempId,
      body: text,
      createdAt: new Date().toISOString(),
      senderId: session.user.id,
      sender: { id: session.user.id, name: session.user.name ?? "Moi" },
    };
    setBody("");
    setSending(true);
    setMessages((prev) => [...prev, optimistic]);
    const { res, data } = await fetchJson<{
      message?: Message;
      error?: string;
    }>(`/api/conversations/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: text }),
    });
    setSending(false);
    if (!res.ok || !data?.message) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setBody(text);
      toast.error(data?.error ?? "Envoi impossible");
      return;
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === tempId ? data.message! : m)),
    );
    const confirmedId = data.message.id;
    setSettledIds((prev) => new Set(prev ?? []).add(confirmedId));
    toast.success("Message envoyé");
    notifyInboxUpdated();
    void load();
  }

  async function resolveIssue(
    issue: OpenIssue,
    action: "authorize_return" | "confirm_return" | "confirm_change" | "reject" | "resolve",
  ) {
    if (action === "reject" || action === "resolve") {
      const label = action === "reject" ? "Refuser" : "Clôturer";
      if (!(await askConfirm({ title: `${label} ce signalement ?`, confirmLabel: label }))) return;
    }
    setActing(true);
    const { res, data } = await fetchJson<{ error?: string }>(
      `/api/orders/${issue.orderId}/issues/${issue.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      },
    );
    setActing(false);
    if (!res.ok) {
      toast.error(data?.error ?? "Action impossible");
      return;
    }
    toast.success(
      {
        authorize_return: "Proposé : le client est prévenu",
        confirm_return: "Article reçu : le client est prévenu",
        confirm_change: "Changement confirmé",
        reject: "Signalement refusé",
        resolve: "Signalement clôturé",
      }[action],
    );
    await load();
  }

  if (isPending || loading) {
    return (
      <div className="space-y-3 px-3 py-4" role="status" aria-label="Chargement">
        {[60, 45, 70, 40, 55].map((w, i) => (
          <div key={i} className={cn("flex", i % 2 ? "justify-end" : "justify-start")}>
            <Skeleton className="h-10 rounded-2xl" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
    );
  }

  if (!session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-primary">
          {t("auth.login")}
        </Link>
      </div>
    );
  }

  const isBuyer = conversation?.buyer.id === session.user.id;
  const title = isBuyer
    ? conversation?.shop.name
    : conversation?.buyer.name;
  const hasUrgent = messages.some((m) => m.isUrgent && m.requiresAck);
  const offerProduct =
    !isBuyer && conversation?.product && conversation.product.priceCents != null
      ? { ...conversation.product, priceCents: conversation.product.priceCents }
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-border bg-background px-4 pb-3 pt-0">
        <div className="min-w-0">
          <p className="flex items-center gap-2 truncate font-heading text-sm font-bold">
            {title}
            {hasUrgent && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-400">
                <AlertTriangle className="size-3" />
                {t("messages.urgent")}
              </span>
            )}
          </p>
          {conversation?.wantedRequest && (
            <Link
              href={`/wanted/${conversation.wantedRequest.id}`}
              className="truncate text-[11px] text-primary"
            >
              Je cherche · {conversation.wantedRequest.title}
            </Link>
          )}
          {conversation?.product && (
            <Link
              href={`/product/${conversation.product.id}`}
              className="truncate text-[11px] text-primary"
            >
              {conversation.product.title}
            </Link>
          )}
        </div>
      </div>

      {!isBuyer && openIssues.length > 0 && (
        <div className="max-h-[50%] shrink-0 space-y-2 overflow-y-auto border-b border-amber-500/30 bg-amber-500/10 px-3 py-3">
          {openIssues.map((issue) => (
            <div key={issue.id} className="rounded-xl border border-amber-500/40 bg-surface p-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-amber-400">
                <AlertTriangle className="size-3.5" />
                {statusWord("issue", issue.type)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {issue.description}
              </p>
              <PhotoRow photos={issue.photos} />
              {issue.returnState && issue.returnState !== "NONE" && !runs[issue.id] ? (
                <p className="mt-1.5 text-[11px] font-semibold">
                  {issue.returnState === "AUTHORIZED"
                    ? "Le client peut rapporter l’article : confirmez quand vous l’avez en main."
                    : "Article rendu : faites-le livrer à nouveau, confirmez le changement, ou clôturez."}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-2">
                {issue.returnState === "AUTHORIZED" ? (
                  runs[issue.id] === "BACK" ? null : (
                    <Button
                      size="sm"
                      disabled={acting}
                      className="h-8 cursor-pointer bg-amber-500 text-black hover:bg-amber-400"
                      onClick={() => resolveIssue(issue, "confirm_return")}
                    >
                      J&apos;ai reçu l&apos;article
                    </Button>
                  )
                ) : runs[issue.id] ? null : (
                  <>
                    <Button
                      size="sm"
                      disabled={acting}
                      className="h-8 cursor-pointer bg-amber-500 text-black hover:bg-amber-400"
                      onClick={() => resolveIssue(issue, "confirm_change")}
                    >
                      Confirmer le changement
                    </Button>
                    {issue.returnState === "NONE" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={acting}
                        className="h-8 cursor-pointer"
                        onClick={() => resolveIssue(issue, "authorize_return")}
                      >
                        Proposer de rapporter l’article
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={acting}
                      className="h-8 cursor-pointer"
                      onClick={() => resolveIssue(issue, "resolve")}
                    >
                      Clôturer
                    </Button>
                  </>
                )}
                {runs[issue.id]?.endsWith("MOVING") ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={acting}
                    className="h-8 cursor-pointer border-destructive/40 text-destructive"
                    onClick={() => resolveIssue(issue, "reject")}
                  >
                    Refuser
                  </Button>
                )}
                <Link
                  href={`/orders/${issue.orderId}`}
                  className="inline-flex h-8 items-center text-[11px] font-semibold text-primary"
                >
                  Voir commande →
                </Link>
              </div>
              <IssueRun
                orderId={issue.orderId}
                issueId={issue.id}
                viewer="SHOP"
                onRun={(run) => setRuns((all) => (all[issue.id] === run ? all : { ...all, [issue.id]: run }))}
                returnState={issue.returnState}
                onReturnState={() => void load()}
              />
            </div>
          ))}
        </div>
      )}

      <div
        ref={threadRef}
        className="min-h-0 min-w-0 flex-1 space-y-2 overflow-x-hidden overflow-y-auto px-3 py-4"
      >
        {messages.map((m) => {
          const mine = m.senderId === session.user.id;
          const urgent = Boolean(m.isUrgent);
          const pending = Boolean(m.requiresAck);
          if (m.shipDeal) {
            return (
              <div
                key={m.id}
                className={cn(
                  "flex min-w-0 flex-col",
                  mine ? "items-end" : "items-start",
                  settledIds && !settledIds.has(m.id) && "ss-bubble-in",
                )}
              >
                <ShipDealMessageCard
                  deal={m.shipDeal}
                  isBuyer={isBuyer}
                  shopKind={conversation?.shop.businessType}
                  onChanged={() => void load()}
                />
                <p className="mt-1 px-1 text-[10px] text-muted-foreground">
                  {new Date(m.createdAt).toLocaleTimeString("fr-FR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            );
          }
          return (
            <div
              key={m.id}
              className={cn(
                "flex min-w-0",
                mine ? "justify-end" : "justify-start",
                settledIds && !settledIds.has(m.id) && "ss-bubble-in",
              )}
            >
              <div
                className={cn(
                  "min-w-0 max-w-[min(80%,22rem)] overflow-hidden rounded-2xl px-3 py-2 text-sm",
                  urgent
                    ? "rounded-bl-md border border-amber-500/50 bg-amber-500/15 text-amber-50"
                    : mine
                      ? "rounded-br-md bg-primary text-white"
                      : "rounded-bl-md bg-muted text-foreground",
                )}
              >
                {urgent && (
                  <p className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-amber-400">
                    <AlertTriangle className="size-3" />
                    Urgence
                    {pending && " · non lu"}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {m.body}
                </p>
                <p
                  className={cn(
                    "mt-1 text-[10px]",
                    urgent
                      ? "text-amber-200/70"
                      : mine
                        ? "text-white/70"
                        : "text-muted-foreground",
                  )}
                >
                  {new Date(m.createdAt).toLocaleTimeString("fr-FR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {offerProduct ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-3 pt-2">
          <button
            type="button"
            onClick={() => setOfferOpen(true)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[#FF6600]/60 bg-[#FF6600]/10 px-3 text-xs font-semibold text-[#FF6600]"
          >
            <Tag className="size-3.5" aria-hidden />
            Faire une offre
          </button>
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">
            ShopDeal privé ou précommande
          </span>
        </div>
      ) : null}

      <div
        className={cn(
          "flex shrink-0 gap-2 bg-background p-3",
          !offerProduct && "border-t border-border",
        )}
      >
        <Input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={
            !isBuyer && hasUrgent
              ? t("messages.ackPlaceholder")
              : t("messages.writePlaceholder")
          }
          className="h-11 bg-surface-2"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              send();
            }
          }}
        />
        <Button
          onClick={send}
          disabled={sending || !body.trim()}
          className="h-11 shrink-0"
        >
          <Send className="size-4" />
        </Button>
      </div>

      {offerProduct ? (
        <ShipDealOfferDialog
          open={offerOpen}
          onOpenChange={setOfferOpen}
          conversationId={id}
          productId={offerProduct.id}
          productTitle={offerProduct.title}
          publicPriceCents={offerProduct.priceCents}
          offerOptions={offerOptions}
          onCreated={() => {
            notifyInboxUpdated();
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

export default function ConversationPage() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={<PageLoader />}>
        <ChatInner />
      </Suspense>
    </div>
  );
}
