"use client";

/**
 * Discussion d'une livraison. L'acheteur écrit au livreur (ici ou sur
 * WhatsApp) ; le livreur lui répond ; la société du livreur lit sans écrire.
 * La page écoute les changements (requête gardée par le serveur jusqu'au
 * prochain message ou lecture) et s'arrête quand l'onglet est caché.
 */
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { ProfileAvatar } from "@/components/profile/settings-ui";
import { ErrorState } from "@/components/shop-users/ui";
import {
  chatIntro,
  loadDeliveryChat,
  pauseFor,
  sendDeliveryMessage,
  waitDeliveryChat,
  whatsappHref,
  type DeliveryChat,
  type DeliveryChatMessage,
} from "@/lib/delivery-chat-client";
import { useRequireSession } from "@/lib/use-require-session";
import { cn } from "@/lib/utils";
import { Loader2, MessageCircle, Phone, SendHorizontal } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

const MAX = 1000;

function timeText(iso: string) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (new Date().toDateString() === date.toDateString()) return time;
  return `${date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} · ${time}`;
}

function noticeText(data: DeliveryChat) {
  if (data.role === "company") {
    return "Vous lisez la discussion entre le client et votre livreur. Seuls eux deux peuvent écrire.";
  }
  if (data.role === "courier") return "Le client voit vos messages dans son suivi de livraison.";
  return "Vos messages arrivent dans l’app du livreur. Sa société peut les lire.";
}

function closedText(data: DeliveryChat) {
  if (data.role === "company") return "Lecture seule : seuls le client et le livreur écrivent.";
  if (!data.open) return "La course est terminée : la discussion est fermée.";
  return "Ce livreur n’a pas l’app Kuetu Shop : appelez-le ou écrivez-lui sur WhatsApp.";
}

export default function DeliveryChatPage() {
  const { id } = useParams<{ id: string }>();
  usePageBack({ fallbackHref: `/orders/${id}` });
  const { allowed } = useRequireSession();
  const [data, setData] = useState<DeliveryChat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await loadDeliveryChat(id));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Discussion indisponible");
    }
  }, [id]);

  // Écoute tant que l'onglet est visible ; rien ne tourne quand il est caché.
  useEffect(() => {
    if (!allowed) return;
    let stop: AbortController | null = null;
    let version: string | null = null;
    const listen = () => {
      if (stop || document.visibilityState !== "visible") return;
      const run = new AbortController();
      stop = run;
      void (async () => {
        let failures = 0;
        while (!run.signal.aborted) {
          const started = Date.now();
          try {
            const res = await waitDeliveryChat(id, version, run.signal);
            failures = 0;
            if ("unchanged" in res) {
              // Réponse anormalement rapide (serveur occupé) : on souffle.
              const rest = res.retryMs ?? (Date.now() - started < 2_000 ? 3_000 : 0);
              if (rest) await pauseFor(rest, run.signal);
              continue;
            }
            version = res.version;
            setData(res);
            setError(null);
          } catch (cause) {
            if (run.signal.aborted) break;
            if (!version) setError(cause instanceof Error ? cause.message : "Discussion indisponible");
            failures += 1;
            await pauseFor(Math.min(30_000, 1_000 * 2 ** failures), run.signal);
          }
        }
      })();
    };
    const halt = () => {
      stop?.abort();
      stop = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? listen() : halt());
    listen();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      halt();
    };
  }, [allowed, id]);

  const count = data?.messages.length ?? 0;
  useEffect(() => {
    if (count) endRef.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const { message } = await sendDeliveryMessage(id, body);
      setDraft("");
      setData((prev) => (prev ? { ...prev, messages: [...prev.messages, message] } : prev));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Message non envoyé");
      void load();
    } finally {
      setSending(false);
    }
  }

  if (!allowed || (!data && !error)) return <PageLoader />;
  if (!data) {
    return (
      <div className="mx-auto max-w-xl px-4">
        <ErrorState message={error ?? "Discussion indisponible"} onRetry={() => void load()} />
      </div>
    );
  }

  const other =
    data.role === "buyer"
      ? { name: data.courier?.name ?? "Votre livreur", image: data.courier?.image ?? null }
      : data.role === "courier"
        ? { name: data.buyer.name, image: data.buyer.image }
        : { name: `${data.buyer.name} et ${data.courier?.name ?? "le livreur"}`, image: null };
  const phone = data.role === "buyer" ? (data.courier?.phone ?? null) : null;
  const whatsapp = phone ? whatsappHref(phone, chatIntro(data.order.title)) : null;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-4 pb-4">
      <header className="flex items-center gap-3 border-b border-border pb-3">
        <ProfileAvatar name={other.name} image={other.image} className="size-10 text-base" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base leading-6 font-extrabold">{other.name}</h1>
          <p className="truncate text-xs text-muted-foreground">Livraison · {data.order.title}</p>
        </div>
        {whatsapp ? (
          <a
            href={whatsapp}
            target="_blank"
            rel="noreferrer"
            aria-label="Écrire ou appeler sur WhatsApp"
            title="WhatsApp : message ou appel"
            className="grid size-10 place-items-center rounded-full bg-[#25D366]/15 text-[#128C7E] dark:text-[#25D366]"
          >
            <MessageCircle className="size-5" />
          </a>
        ) : null}
        {phone ? (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
            aria-label="Appeler le livreur"
            className="grid size-10 place-items-center rounded-full border border-border bg-card"
          >
            <Phone className="size-4.5" />
          </a>
        ) : null}
      </header>

      <div className="flex flex-1 flex-col gap-2 py-3" aria-live="polite">
        <p className="mb-1 px-3 text-center text-xs leading-[17px] text-muted-foreground">
          {noticeText(data)}
        </p>
        {data.messages.map((row) => (
          <Bubble key={row.id} row={row} data={data} />
        ))}
        <div ref={endRef} />
      </div>

      {data.canWrite ? (
        <form
          onSubmit={send}
          className="sticky bottom-[calc(5.75rem+env(safe-area-inset-bottom,0px))] flex items-end gap-2 border-t border-border bg-background pt-3"
        >
          <label htmlFor="delivery-chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="delivery-chat-input"
            value={draft}
            maxLength={MAX}
            rows={1}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={data.role === "buyer" ? "Écrire au livreur" : "Écrire au client"}
            className="max-h-28 min-h-11 flex-1 resize-none rounded-[22px] border border-border bg-muted/60 px-4 py-2.5 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Envoyer"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-[#0A84FF] text-white disabled:cursor-default disabled:opacity-40"
          >
            {sending ? <Loader2 className="size-5 animate-spin" /> : <SendHorizontal className="size-5" />}
          </button>
        </form>
      ) : (
        <p className="border-t border-border pt-3 text-center text-[13px] leading-[18px] text-muted-foreground">
          {closedText(data)}
        </p>
      )}
    </div>
  );
}

function Bubble({ row, data }: { row: DeliveryChatMessage; data: DeliveryChat }) {
  // Pour la société, « à droite » = le livreur (son équipe).
  const right = data.role === "company" ? row.from === "courier" : row.mine;
  const who =
    data.role === "company"
      ? row.from === "courier"
        ? (data.courier?.name ?? "Livreur")
        : data.buyer.name
      : null;
  return (
    <div className={cn("flex", right && "justify-end")}>
      <div
        className={cn(
          "max-w-[80%] rounded-[18px] px-3 py-1.5",
          right ? "bg-[#0A84FF] text-white" : "bg-[#E5E5EA] text-foreground dark:bg-[#3A3A3C]",
        )}
      >
        {who ? (
          <p className={cn("text-[11px] font-extrabold", right ? "text-white/80" : "text-muted-foreground")}>
            {who}
          </p>
        ) : null}
        <p className="text-[15px] leading-[21px] break-words whitespace-pre-wrap">{row.body}</p>
        <p className={cn("mt-0.5 text-right text-[11px]", right ? "text-white/75" : "text-muted-foreground")}>
          {timeText(row.createdAt)}
          {row.mine && row.readAt ? " · Lu" : ""}
        </p>
      </div>
    </div>
  );
}
