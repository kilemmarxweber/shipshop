"use client";

import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/components/profile/settings-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchJson } from "@/lib/fetch-json";
import { useRequireSession } from "@/lib/use-require-session";
import {
  Bike,
  CalendarDays,
  CircleAlert,
  Clock,
  CreditCard,
  Heart,
  Hourglass,
  Link2,
  MessageCircle,
  Package,
  QrCode,
  Receipt,
  Store,
  User,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type TodoCode =
  | "orders"
  | "issues"
  | "wallet"
  | "payments"
  | "shopOrders"
  | "events"
  | "deliveries"
  | "shop"
  | "tickets";

type DeletionRequest = { requestedAt: string } | null;

type DeletionState = {
  request: DeletionRequest;
  todos: { code: TodoCode; count: number; blocking: boolean }[];
  /** Null : compte créé par téléphone ou réseau social sans e-mail. */
  email: string | null;
};

const TODO: Record<
  TodoCode,
  { icon: LucideIcon; label: string; hint: string; href?: string }
> = {
  orders: {
    icon: Receipt,
    label: "Commandes en cours",
    hint: "Attends de les recevoir",
    href: "/orders",
  },
  issues: {
    icon: CircleAlert,
    label: "Litiges ouverts",
    hint: "Attends la réponse du vendeur",
    href: "/orders",
  },
  wallet: {
    icon: Wallet,
    label: "Portefeuille non vide",
    hint: "Retire ou dépense ton solde",
    href: "/wallet",
  },
  payments: {
    icon: Clock,
    label: "Paiements en attente",
    hint: "Ils se terminent tout seuls",
    href: "/wallet",
  },
  shopOrders: {
    icon: Package,
    label: "Ventes à livrer",
    hint: "Termine les commandes de tes clients",
    href: "/shops/orders",
  },
  events: {
    icon: CalendarDays,
    label: "Événements non terminés",
    hint: "Attends la fin et le versement",
  },
  deliveries: {
    icon: Bike,
    label: "Livraisons en cours",
    hint: "Termine tes courses",
    href: "/courier",
  },
  shop: {
    icon: Store,
    label: "Ta boutique sera fermée",
    hint: "Tes articles ne seront plus en vente",
    href: "/shops",
  },
  tickets: {
    icon: QrCode,
    label: "Billets à venir",
    hint: "Tu ne pourras plus les présenter",
    href: "/tickets",
  },
};

const DELETED: [LucideIcon, string][] = [
  [User, "Nom, photo, e-mail et téléphone"],
  [Link2, "Connexions Google, Facebook et TikTok"],
  [MessageCircle, "Messages, commentaires et publications"],
  [Heart, "J’aime, abonnements et historique"],
  [CreditCard, "Pièces d’identité et numéros Mobile Money"],
];

async function readState() {
  const { res, data } = await fetchJson<DeletionState & { error?: string }>(
    "/api/account/deletion",
    { cache: "no-store" },
  );
  if (!res.ok || !data) {
    return {
      ok: false as const,
      error: data?.error ?? "Impossible de charger l’état du compte",
    };
  }
  return { ok: true as const, state: data };
}

/** Rouge assez sombre pour porter du texte blanc (contraste AA). */
const DANGER = "bg-[#D92D20] text-white hover:bg-[#c0271c]";

/**
 * Supprimer mon compte (comme l'app) : ce qui part, ce qui reste, ce qu'il
 * faut régler, puis la demande, annulable tant qu'elle n'est pas traitée.
 */
export default function DeleteAccountPage() {
  usePageBack({ fallbackHref: "/profile/settings/account" });
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const top = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<DeletionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  // Toujours relu : une commande a pu se terminer entre deux visites.
  const apply = useCallback((result: Awaited<ReturnType<typeof readState>>) => {
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setData(result.state);
  }, []);
  const load = useCallback(() => void readState().then(apply), [apply]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void readState().then((result) => {
      if (alive) apply(result);
    });
    return () => {
      alive = false;
    };
  }, [userId, apply]);

  async function send(method: "POST" | "DELETE") {
    setBusy(true);
    const { res, data: next } = await fetchJson<{
      request?: DeletionRequest;
      error?: string;
    }>("/api/account/deletion", { method });
    setBusy(false);
    setConfirming(false);
    if (!res.ok || !next || next.request === undefined) {
      toast.error(
        next?.error ??
          (method === "POST"
            ? "Demande non envoyée, réessaie"
            : "Annulation impossible, réessaie"),
      );
      return;
    }
    setData((before) =>
      before ? { ...before, request: next.request ?? null } : before,
    );
    if (method === "POST") {
      top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      toast.success("Demande annulée, ton compte reste actif");
    }
  }

  if (error && !data) {
    return (
      <SettingsPage title="Supprimer mon compte">
        <div className="flex flex-col items-center gap-4 px-3 pt-10 text-center">
          <p className="text-[13px] text-muted-foreground">{error}</p>
          <button
            type="button"
            onClick={load}
            className="cursor-pointer rounded-full border border-[rgba(127,127,140,0.22)] px-5 py-2.5 font-bold"
          >
            Réessayer
          </button>
        </div>
      </SettingsPage>
    );
  }
  if (!data) return <PageLoader />;

  const request = data.request;
  // La liste des codes peut grandir côté serveur avant le site.
  const todos = data.todos.filter((todo) => TODO[todo.code]);
  const blocking = todos.filter((todo) => todo.blocking);
  const notices = todos.filter((todo) => !todo.blocking);
  const todoRow = (todo: DeletionState["todos"][number]) => {
    const { icon, label, hint, href } = TODO[todo.code];
    return (
      <SettingsRow
        key={todo.code}
        accent
        icon={icon}
        label={label}
        hint={hint}
        value={todo.count > 1 ? String(todo.count) : undefined}
        href={href}
      />
    );
  };

  return (
    <div ref={top} className="flex flex-1 scroll-mt-14 flex-col">
      <SettingsPage title="Supprimer mon compte">
        {request ? (
          <div
            aria-live="polite"
            className="ss-enter flex flex-col gap-3.5 rounded-[14px] bg-card p-4"
          >
            <div className="flex items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-primary/15 text-primary">
                <Hourglass className="size-5" />
              </span>
              <div>
                <p className="text-[17px] leading-[22px] font-extrabold">
                  Demande envoyée
                </p>
                <p className="text-[13px] text-muted-foreground">
                  Le{" "}
                  {new Date(request.requestedAt).toLocaleDateString("fr-FR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </p>
              </div>
            </div>
            <p className="text-sm leading-5">
              {data.email
                ? `Nous t’écrirons à ${data.email} quand ton compte sera supprimé.`
                : "Tu seras déconnecté quand ton compte sera supprimé."}{" "}
              D’ici là, tu peux encore l’utiliser.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void send("DELETE")}
              className="min-h-12 cursor-pointer rounded-full border border-[rgba(127,127,140,0.22)] font-extrabold disabled:opacity-60"
            >
              {busy ? "…" : "Annuler ma demande"}
            </button>
          </div>
        ) : (
          <p className="-mt-2 px-3 text-[15px] leading-[21px] text-muted-foreground">
            Ton compte et tes données seront effacés pour de bon.
          </p>
        )}

        {blocking.length > 0 ? (
          <SettingsSection
            title="À régler avant"
            note={
              request
                ? "Ton compte sera supprimé une fois ces points réglés."
                : "Tu peux envoyer ta demande maintenant. Ton compte sera supprimé une fois ces points réglés."
            }
          >
            {blocking.map(todoRow)}
          </SettingsSection>
        ) : null}

        {notices.length > 0 ? (
          <SettingsSection title="À savoir">{notices.map(todoRow)}</SettingsSection>
        ) : null}

        <SettingsSection title="Ce qui est effacé">
          {DELETED.map(([icon, label]) => (
            <SettingsRow key={label} icon={icon} label={label} />
          ))}
        </SettingsSection>

        <SettingsSection title="Ce qui est conservé">
          <SettingsRow
            icon={Receipt}
            label="Commandes et paiements"
            hint="Sans ton nom ni tes coordonnées, pour les litiges et la comptabilité"
          />
        </SettingsSection>

        {!request ? (
          <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-10 -mx-4 border-t border-border bg-background px-4 pt-3 pb-3">
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className={`min-h-[50px] w-full cursor-pointer rounded-full px-4 text-[15px] font-extrabold transition-colors ${DANGER}`}
            >
              Demander la suppression
            </button>
          </div>
        ) : null}
      </SettingsPage>

      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (!busy) setConfirming(open);
        }}
      >
        <DialogContent showCloseButton={false} className="gap-3 rounded-[20px] p-5">
          <DialogTitle className="text-xl font-extrabold">
            Supprimer ton compte ?
          </DialogTitle>
          <DialogDescription className="text-sm leading-5">
            Nous recevrons ta demande tout de suite. Tu peux l’annuler ici tant
            que ton compte n’est pas supprimé.
          </DialogDescription>
          <div className="mt-1 flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="min-h-12 cursor-pointer rounded-[14px] border border-[rgba(127,127,140,0.22)] bg-card text-base font-bold"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void send("POST")}
              className={`min-h-12 cursor-pointer rounded-[14px] px-3 text-base font-extrabold disabled:opacity-60 ${DANGER}`}
            >
              {busy ? "…" : "Demander"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
