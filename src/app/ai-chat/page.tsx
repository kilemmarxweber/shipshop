"use client";

import { BackButton } from "@/components/back-button";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  CalendarDays,
  Compass,
  Radio,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  SquarePen,
  Store,
  Tag,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { mediaCoverUrl } from "@/lib/media";

type ProductCard = {
  id: string;
  title: string;
  priceCents: number;
  currency?: string;
  images?: string[];
};

type AssistLink = {
  id: string;
  kind: "product" | "shop" | "live" | "event" | "challenge" | "order" | "wanted" | "route";
  title: string;
  subtitle?: string | null;
  href: string;
  imageUrl?: string | null;
};

type Focus = { shopSlug?: string | null; productId?: string | null; lastQuery?: string | null };

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  products?: ProductCard[];
  links?: AssistLink[];
  followUps?: string[];
};

type ChatReply = {
  reply?: string;
  products?: ProductCard[];
  links?: AssistLink[];
  followUps?: string[];
  focus?: Focus;
  error?: string;
};

/** Mêmes questions que l'app. */
const QUICK_TOPICS = [
  "C’est quoi Kuetu Shop ?",
  "Comment acheter ?",
  "Quels moyens de paiement ?",
  "Comment se passe la livraison ?",
  "Comment vendre sur Kuetu Shop ?",
  "Comment fonctionne Je cherche ?",
];

const PRODUCT_TOPICS = [
  "Ce produit est-il disponible ?",
  "Le Business est-il vérifié ?",
  "Est-elle ouverte maintenant ?",
  "Puis-je négocier le prix ?",
];

const SUGGESTIONS = [
  { icon: "/ai/icon-0.webp", label: "Quel est le meilleur smartphone ?", glow: "rgba(255,90,31,0.22)" },
  { icon: "/ai/icon-1.webp", label: "Montre-moi des robes élégantes", glow: "rgba(168,85,247,0.22)" },
  { icon: "/ai/icon-2.webp", label: "Aide-moi à trouver un produit", glow: "rgba(34,211,238,0.20)" },
];

const LINK_ICON: Record<AssistLink["kind"], LucideIcon> = {
  product: Tag,
  shop: Store,
  live: Radio,
  event: CalendarDays,
  challenge: Trophy,
  order: Receipt,
  wanted: Search,
  route: Compass,
};

const HISTORY_KEY = "ai.chat.v1";
const HISTORY_MAX = 40;
/** Moment où l'on a quitté le chat (onglet caché ou page fermée). */
const LEFT_AT_KEY = "ai.chat.leftAt.v1";
/** Absent plus de 3 min : conversation effacée au retour (comme l'app). */
const IDLE_CLEAR_MS = 3 * 60_000;

function leftTooLong() {
  const at = Number(localStorage.getItem(LEFT_AT_KEY) ?? 0);
  return at > 0 && Date.now() - at > IDLE_CLEAR_MS;
}

function loadHistory(): ChatMessage[] {
  try {
    if (leftTooLong()) {
      localStorage.removeItem(HISTORY_KEY);
      return [];
    }
    const rows = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as ChatMessage[];
    return Array.isArray(rows) ? rows.slice(-HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

/** Liens de l'assistant écrits pour l'app (« /(tabs)/… ») → pages du site. */
function siteHref(href: string) {
  const path = href.replace(/^\/\(tabs\)/, "") || "/";
  if (path === "/boutique" || path.startsWith("/boutique?")) return "/discover";
  return path;
}

/** Espace insécable avant ? ! : ; — la ponctuation ne passe jamais seule à la ligne. */
function keepPunct(text: string) {
  return text.replace(/ ([?!:;»])/g, "\u00a0$1").replace(/« /g, "«\u00a0");
}

function TypingDots() {
  return (
    <div
      className="mr-auto flex items-center gap-1.5 rounded-2xl rounded-bl-md bg-card px-4 py-3"
      aria-label="L'assistant écrit"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-2 animate-bounce rounded-full bg-muted-foreground"
          style={{ animationDelay: `${i * 140}ms` }}
        />
      ))}
    </div>
  );
}

function AiChat() {
  const router = useRouter();
  const params = useSearchParams();
  const fromProduct = params.get("product");
  const fromShop = params.get("shop");
  const { data: session } = authClient.useSession();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [ready, setReady] = useState(false);
  const [focus, setFocus] = useState<Focus>({ productId: fromProduct, shopSlug: fromShop });
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const empty = messages.length === 0;
  const lastBot = [...messages].reverse().find((m) => m.role === "assistant");

  // Historique local, lu après le montage (même rendu que le serveur).
  useEffect(() => {
    const restore = () => {
      setMessages(loadHistory());
      setReady(true);
    };
    restore();
  }, []);

  useEffect(() => {
    if (ready) localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-HISTORY_MAX)));
  }, [messages, ready]);

  // Onglet caché puis revenu après plus de 3 min : on repart de zéro.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        localStorage.setItem(LEFT_AT_KEY, String(Date.now()));
      } else if (leftTooLong()) {
        setMessages([]);
        setFocus({ productId: fromProduct, shopSlug: fromShop });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      localStorage.setItem(LEFT_AT_KEY, String(Date.now()));
    };
  }, [fromProduct, fromShop]);

  useEffect(() => {
    if (messages.length === 0) return;
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  function resetConversation() {
    setMessages([]);
    setFocus({ productId: fromProduct, shopSlug: fromShop });
    inputRef.current?.focus();
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (!session) {
      router.push("/auth/login");
      return;
    }
    setInput("");
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", text: trimmed }]);
    setBusy(true);
    try {
      const { res, data } = await fetchJson<ChatReply>("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Le contexte (produit, boutique, dernière recherche) suit la conversation.
        body: JSON.stringify({ message: trimmed, focus }),
      });
      if (!res.ok && !data?.reply) throw new Error(data?.error ?? "Assistant indisponible");
      if (data?.focus) setFocus(data.focus);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: data?.reply ?? "Je n’ai pas trouvé de réponse. Reformulez ou ouvrez Découvrir.",
          products: data?.products ?? [],
          links: data?.links ?? [],
          followUps: data?.followUps ?? [],
        },
      ]);
    } catch (cause) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          text:
            cause instanceof Error && cause.message !== "Failed to fetch"
              ? cause.message
              : "Pas de connexion. Réessayez dans un instant.",
        },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const topics = fromProduct || fromShop ? PRODUCT_TOPICS : QUICK_TOPICS;

  // Toute la page défile (molette et doigt partout) ; seule la saisie reste en bas.
  return (
    <div className="tablet-grow mx-auto flex w-full max-w-lg flex-1 flex-col px-3 pt-2">
      <header className="mb-2 flex items-center gap-2">
        <BackButton inline fixed={false} fallbackHref="/" />
        {/* eslint-disable-next-line @next/next/no-img-element -- petite image locale */}
        <img src="/ai/robot.webp" alt="" className="size-10 shrink-0 rounded-full bg-card object-contain p-0.5" />
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-base leading-tight font-extrabold">Assistant Kuetu Shop</h1>
          <p className={cn("text-xs font-semibold", busy ? "text-primary" : "text-emerald-500")}>
            {busy ? "écrit…" : "En ligne · réponse immédiate"}
          </p>
        </div>
        {!empty ? (
          <button
            type="button"
            onClick={resetConversation}
            className="grid size-10 cursor-pointer place-items-center rounded-full hover:bg-muted"
            aria-label="Nouvelle conversation"
            title="Nouvelle conversation"
          >
            <SquarePen className="size-5" />
          </button>
        ) : null}
      </header>

      <div className="flex-1" aria-live="polite">
        {empty ? (
          <div className="flex flex-col items-center px-1 pb-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- petite image locale */}
            <img src="/ai/robot.webp" alt="Assistant Kuetu Shop" className="h-36 w-auto object-contain" />
            <p className="font-heading text-2xl font-extrabold">Bonjour !</p>
            <p className="text-sm">Je suis votre assistant</p>
            <p className="text-sm font-extrabold">Kuetu Shop 🤖</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Posez-moi une question, trouvez un produit
              <br />
              ou demandez conseil.
            </p>

            {fromProduct || fromShop ? (
              <div className="mt-4 flex w-full items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-left text-sm font-semibold">
                <Tag className="size-4 shrink-0 text-primary" />
                Pose-moi une question sur ce {fromProduct ? "produit" : "vendeur"} et son Business.
              </div>
            ) : null}

            {/* Toujours 2 par ligne, même largeur : une question longue passe sur 2 lignes. */}
            <div className="mt-3 grid w-full grid-cols-2 gap-2">
              {topics.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => void send(topic)}
                  className="min-h-11 cursor-pointer rounded-2xl border border-border bg-card px-3 py-2 text-center text-[13px] leading-4 font-bold text-balance transition-colors hover:border-primary/50 active:scale-[0.98]"
                >
                  {keepPunct(topic)}
                </button>
              ))}
            </div>

            <div className="mt-3 flex w-full flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => void send(s.label)}
                  className="flex cursor-pointer items-center gap-3 rounded-full border border-border bg-card px-2.5 py-2 text-left text-sm font-bold transition-colors hover:border-primary/50 active:scale-[0.99]"
                >
                  <span
                    className="grid size-11 shrink-0 place-items-center rounded-full"
                    style={{ background: s.glow }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- petite icône locale */}
                    <img src={s.icon} alt="" className="size-7 object-contain" />
                  </span>
                  {keepPunct(s.label)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 pb-2">
            {messages.map((item) => {
              const extraLinks = item.links?.filter((link) => link.kind !== "product") ?? [];
              return (
                <div key={item.id} className="flex flex-col gap-2">
                  <div
                    className={cn(
                      "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line",
                      item.role === "user"
                        ? "ml-auto rounded-br-md bg-primary text-primary-foreground"
                        : "mr-auto rounded-bl-md bg-card text-foreground",
                    )}
                  >
                    {keepPunct(item.text)}
                  </div>

                  {item.products?.length ? (
                    <div>
                      <p className="mb-1.5 flex items-baseline justify-between px-1 text-xs">
                        <span className="font-extrabold">Sélection</span>
                        <span className="text-muted-foreground">
                          {item.products.length} article{item.products.length > 1 ? "s" : ""}
                        </span>
                      </p>
                      <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1">
                        {item.products.map((p) => (
                          <Link
                            key={p.id}
                            href={`/product/${p.id}`}
                            className="w-40 shrink-0 snap-start overflow-hidden rounded-2xl border border-border bg-card no-underline"
                          >
                            <span className="relative block aspect-square bg-muted">
                              {mediaCoverUrl(p.images ?? []) ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={mediaCoverUrl(p.images ?? []) ?? undefined} alt="" loading="lazy" className="size-full object-cover" />
                              ) : (
                                <ShoppingBag className="absolute inset-0 m-auto size-7 text-muted-foreground" />
                              )}
                              <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/75 px-2 py-0.5 text-xs font-extrabold text-white">
                                {formatMoney(p.priceCents, p.currency)}
                              </span>
                            </span>
                            <span className="line-clamp-2 px-2 pt-1.5 text-xs font-bold text-foreground">
                              {p.title}
                            </span>
                            <span className="flex items-center gap-1 px-2 pt-1 pb-2 text-xs font-extrabold text-primary">
                              Voir <ArrowRight className="size-3" />
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {item.id === lastBot?.id && !busy && item.followUps?.length ? (
                    <div className="grid grid-cols-2 gap-2">
                      {item.followUps.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void send(q)}
                          className="min-h-10 cursor-pointer rounded-2xl border border-primary/45 px-2.5 py-1.5 text-center text-[13px] leading-4 font-bold text-balance text-primary last:odd:col-span-2 hover:bg-primary/10"
                        >
                          {keepPunct(q)}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {extraLinks.length ? (
                    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                      {extraLinks.map((link) => {
                        const Icon = LINK_ICON[link.kind] ?? Compass;
                        return (
                          <Link
                            key={`${link.kind}-${link.id}`}
                            href={siteHref(link.href)}
                            className="flex max-w-60 shrink-0 items-center gap-2 rounded-full border border-border bg-card py-1.5 pr-3 pl-1.5 text-xs font-bold text-foreground no-underline hover:border-primary/50"
                          >
                            <span className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/10">
                              {link.imageUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={link.imageUrl} alt="" className="size-full object-cover" />
                              ) : (
                                <Icon className="size-3.5 text-primary" />
                              )}
                            </span>
                            <span className="truncate">{link.title}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {busy ? <TypingDots /> : null}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 z-20 bg-background pt-2 pb-3">
      <form
        className="flex items-center gap-2 rounded-full border border-border bg-card py-1.5 pr-1.5 pl-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pose ta question ou cherche un produit…"
          maxLength={500}
          enterKeyHint="send"
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          aria-label="Message à l'assistant"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Envoyer"
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-gradient-to-br from-[#FF7A3D] via-[#FF5A1F] to-[#E8460F] text-white transition-opacity disabled:opacity-45"
        >
          <Send className="size-4" />
        </button>
      </form>
      </div>
      <div ref={bottomRef} />
    </div>
  );
}

export default function AiChatPage() {
  return (
    <Suspense fallback={null}>
      <AiChat />
    </Suspense>
  );
}
