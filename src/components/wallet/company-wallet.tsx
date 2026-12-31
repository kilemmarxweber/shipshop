"use client";

/**
 * Portefeuille d'un partenaire de livraison : solde de la société, gains des
 * courses, résultats de chaque livreur et mouvements. Le responsable
 * principal retire vers Mobile Money ; un gestionnaire consulte.
 */
import { useBackLevel } from "@/components/back-nav-context";
import { DateFilter } from "@/components/deliveries/date-filter";
import { formatDayTime } from "@/components/deliveries/delivery-list";
import { WorkTabs } from "@/components/deliveries/tabs";
import { PhoneField } from "@/components/phone-field";
import { ProfileAvatar } from "@/components/profile/settings-ui";
import { FormSheet } from "@/components/shop-users/forms";
import {
  Card,
  Chips,
  EmptyState,
  ErrorState,
  Loading,
  PeoplePage,
  SectionTitle,
  StatGrid,
} from "@/components/shop-users/ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ALL_DAYS, dayFilterText, dayRange, type DayFilter } from "@/lib/day-filter";
import { fetchJson } from "@/lib/fetch-json";
import {
  clearPaymentIdempotencyKey,
  fetchPaymentJson,
  paymentIdempotencyKey,
} from "@/lib/payments/idempotency-client";
import type { RailProvider } from "@/lib/payments/provider";
import { minCashMoveCents } from "@/lib/platform-fee-math";
import { isValidContactPhone } from "@/lib/phone";
import {
  NO_FILTERS,
  partnersApi,
  plural,
  type ActivityStats,
} from "@/lib/shop-users-client";
import { useRequireSession } from "@/lib/use-require-session";
import { useResource } from "@/lib/use-resource";
import { cn, formatMoney } from "@/lib/utils";
import {
  ArrowUp,
  Bike,
  Building2,
  CircleUserRound,
  Loader2,
  ReceiptText,
  RefreshCw,
  Undo2,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

type Money = { currency: string; cents: number };

type CompanyWalletData = {
  company: { id: string; name: string };
  canWithdraw: boolean;
  phone: string | null;
  balances: Money[];
  /** Courses attribuées, pas encore payées. */
  pending: Money[];
  withdrawFeeBps: number;
};

type CourierResult = {
  id: string;
  name: string;
  image: string | null;
  delivered: number;
  ongoing: number;
  failed: number;
  successRate: number | null;
  gains: Money[];
};

type Performance = { gains: Money[]; activity: ActivityStats; couriers: CourierResult[] };

type Entry = {
  id: string;
  kind: "DELIVERY" | "DELIVERY_REVERSAL" | "WITHDRAWAL" | "WITHDRAWAL_REVERSAL" | "LOSS_CHARGE";
  amountCents: number;
  currency: string;
  createdAt: string;
  orderRef: string | null;
  courier: string | null;
  shop: string | null;
  commune: string | null;
  withdrawal: { status: string; provider: string; phone: string; feeCents: number } | null;
};

type EntryPage = { items: Entry[]; page: number; total: number; hasMore: boolean };

type View = "results" | "entries";

const VIEWS = [
  { key: "results", label: "Gains et livreurs" },
  { key: "entries", label: "Mouvements" },
] as const satisfies readonly { key: View; label: string }[];

const PROVIDERS = [
  { key: "MPESA", label: "M-Pesa" },
  { key: "ORANGE", label: "Orange" },
  { key: "AIRTEL", label: "Airtel" },
] as const satisfies readonly { key: RailProvider; label: string }[];

const base = (id: string) => `/api/partners/${encodeURIComponent(id)}`;

async function getJson<T>(url: string): Promise<T> {
  const { res, data } = await fetchJson<T & { error?: string }>(url, { cache: "no-store" });
  if (!res.ok || !data) {
    throw new Error(data?.error ?? "Pas de connexion. Réessayez dans un instant.");
  }
  return data;
}

/** « 12 $US · 4 500 CDF », ou zéro dans la devise donnée. */
function moneyText(list: Money[] | undefined) {
  if (!list?.length) return formatMoney(0, "USD");
  return list.map((row) => formatMoney(row.cents, row.currency)).join(" · ");
}

function minutes(value: number) {
  if (value < 60) return `${value} min`;
  const rest = value % 60;
  return `${Math.floor(value / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`;
}

export function CompanyWallet() {
  const { session } = useRequireSession();
  const userId = session?.user?.id;
  const [picked, setPicked] = useState("");
  const [view, setView] = useState<View>("results");
  const [day, setDay] = useState<DayFilter>(ALL_DAYS);
  const [withdrawing, setWithdrawing] = useState(false);
  // Change après un retrait : solde, résultats et mouvements relus.
  const [round, setRound] = useState(0);

  const companies = useResource(userId ? `partners:${userId}` : null, () =>
    partnersApi.list(NO_FILTERS, 1),
  );
  const list = companies.data?.items ?? [];
  const companyId = list.some((row) => row.id === picked) ? picked : (list[0]?.id ?? "");
  const wallet = useResource(companyId ? `company-wallet:${companyId}:${round}` : null, () =>
    getJson<CompanyWalletData>(`${base(companyId)}/wallet`),
  );

  const data = wallet.data;
  const [main, ...others] = data?.balances ?? [];
  const drawable = (data?.balances ?? []).filter((row) => row.cents > 0);

  return (
    <PeoplePage title="Portefeuille">
      {list.length > 1 ? (
        <Chips
          label="Société"
          options={list.map((row) => ({ key: row.id, label: row.name }))}
          value={companyId}
          onChange={setPicked}
        />
      ) : null}
      {companies.loading || wallet.loading ? (
        <Loading />
      ) : companies.error || wallet.error ? (
        <ErrorState
          message={companies.error ?? wallet.error ?? "Chargement impossible"}
          onRetry={companies.error ? companies.retry : wallet.retry}
        />
      ) : !data ? (
        <EmptyState
          icon={Building2}
          title="Aucune société"
          body="Ce compte ne gère aucun partenaire de livraison."
        />
      ) : (
        <>
          <Card className="gap-1.5 p-[18px]">
            <p className="text-[13px] font-bold text-muted-foreground">{data.company.name}</p>
            <p className="font-heading text-[34px] leading-10 font-extrabold tabular-nums">
              {formatMoney(main?.cents ?? 0, main?.currency ?? "USD")}
            </p>
            {others.map((row) => (
              <p key={row.currency} className="text-base font-extrabold tabular-nums">
                {formatMoney(row.cents, row.currency)}
              </p>
            ))}
            <p className="text-[13px] leading-[19px] text-muted-foreground">
              {data.pending.length
                ? `À venir : ${moneyText(data.pending)}, versés quand les clients confirment la réception.`
                : "Chaque course est versée ici quand le client confirme la réception."}
            </p>
            {data.canWithdraw ? (
              <button
                type="button"
                disabled={!drawable.length}
                onClick={() => setWithdrawing(true)}
                className="mt-2.5 flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-primary px-4 text-base font-extrabold text-primary-foreground outline-none transition-opacity hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-45"
              >
                <ArrowUp aria-hidden className="size-[18px]" />
                Retirer vers Mobile Money
              </button>
            ) : (
              <p className="text-[13px] leading-[19px] text-muted-foreground">
                Seul le responsable principal peut retirer l’argent.
              </p>
            )}
          </Card>
          <PersonalLeftover userId={userId ?? ""} />
          <WorkTabs label="Affichage" options={VIEWS} value={view} onChange={setView} />
          {view === "results" ? (
            <>
              <DateFilter value={day} onChange={setDay} />
              <Results key={`${companyId}:${round}`} companyId={companyId} day={day} />
            </>
          ) : (
            <Entries key={`${companyId}:${round}`} companyId={companyId} />
          )}
          {withdrawing ? (
            <WithdrawSheet
              wallet={data}
              balances={drawable}
              onClose={() => setWithdrawing(false)}
              onDone={() => {
                setWithdrawing(false);
                setRound((value) => value + 1);
              }}
            />
          ) : null}
        </>
      )}
    </PeoplePage>
  );
}

/** Argent déjà sur le compte personnel avant : il reste retirable. */
function PersonalLeftover({ userId }: { userId: string }) {
  const wallet = useResource(userId ? `wallet:${userId}` : null, () =>
    getJson<{ wallet?: { currency?: string; balanceCents?: number }; pots?: Record<string, Record<string, number>> }>(
      "/api/wallet",
    ),
  );
  const pots = wallet.data?.pots ?? {};
  const rows = Object.entries(pots)
    .map(([currency, pot]) => ({
      currency,
      cents: (pot.BUYER ?? 0) + (pot.VENDOR ?? 0) + (pot.COURIER ?? 0),
    }))
    .filter((row) => row.cents > 0);
  if (!rows.length) return null;
  return (
    <Link
      href="/wallet?mine=1"
      className="flex min-h-12 items-center gap-2.5 rounded-[14px] border border-[rgba(127,127,140,0.22)] px-3.5 py-2 text-sm no-underline outline-none hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <CircleUserRound aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 font-semibold">
        {moneyText(rows)} sur votre ancien solde personnel
      </span>
      <span className="shrink-0 font-extrabold text-primary">Retirer</span>
    </Link>
  );
}

function Results({ companyId, day }: { companyId: string; day: DayFilter }) {
  const range = dayRange(day);
  const params = new URLSearchParams();
  if (range.from) params.set("from", range.from.toISOString());
  if (range.to) params.set("to", range.to.toISOString());
  const url = `${base(companyId)}/performance?${params.toString()}`;
  const query = useResource(url, () => getJson<Performance>(url));
  // Autre période : les anciens chiffres restent, grisés, jusqu'à la réponse.
  const [shown, setShown] = useState<Performance | null>(null);
  if (query.data && query.data !== shown) setShown(query.data);
  const data = query.data ?? shown;

  if (!data) {
    if (query.error) return <ErrorState message={query.error} onRetry={query.retry} />;
    return <Loading />;
  }
  const { gains, activity, couriers } = data;
  const when = dayFilterText(day);
  const top = Math.max(1, ...couriers.map((row) => row.delivered));
  return (
    <div
      className={cn("flex flex-col gap-3 transition-opacity", query.loading && "opacity-55")}
      aria-busy={query.loading || undefined}
    >
      <Card className="gap-1">
        <p className="text-[13px] font-bold text-muted-foreground">
          Gains des courses{when ? ` ${when}` : ""}
        </p>
        <p className="font-heading text-[26px] leading-8 font-extrabold text-trust tabular-nums">
          {moneyText(gains)}
        </p>
      </Card>
      <StatGrid
        items={[
          { label: "Livrées", value: activity.completed },
          { label: "En cours", value: activity.ongoing },
          {
            label: "Réussite",
            value: activity.successRate === null ? "—" : `${activity.successRate} %`,
          },
          {
            label: "Temps moyen",
            value: activity.avgDeliveryMin === null ? "—" : minutes(activity.avgDeliveryMin),
          },
        ]}
      />
      <SectionTitle label="Vos livreurs" />
      {couriers.length === 0 ? (
        <EmptyState icon={Users} title="Aucun livreur pour l’instant" />
      ) : (
        couriers.map((row) => (
          <CourierRow key={row.id} companyId={companyId} row={row} top={top} />
        ))
      )}
    </div>
  );
}

/** Un livreur : ses courses livrées (barre), sa réussite et ce qu'il rapporte. */
function CourierRow({ companyId, row, top }: { companyId: string; row: CourierResult; top: number }) {
  const facts = [
    plural(row.delivered, "livrée", "livrées"),
    row.ongoing ? `${row.ongoing} en cours` : "",
    row.failed ? plural(row.failed, "échec", "échecs") : "",
    row.successRate === null ? "" : `${row.successRate} % de réussite`,
  ].filter(Boolean);
  return (
    <Card
      href={`/partner/${encodeURIComponent(companyId)}/couriers/${encodeURIComponent(row.id)}`}
      className="flex-row items-center"
    >
      <ProfileAvatar name={row.name} image={row.image} className="size-[42px] text-base" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="min-w-0 text-[15px] leading-5 font-extrabold break-words">{row.name}</p>
          <p
            className={cn(
              "shrink-0 text-sm font-extrabold tabular-nums",
              row.gains.length ? "text-trust" : "text-muted-foreground",
            )}
          >
            {moneyText(row.gains)}
          </p>
        </div>
        <p className="text-xs leading-[17px] text-muted-foreground">{facts.join(" · ")}</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-[rgba(127,127,140,0.18)]">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.round((row.delivered / top) * 100)}%` }}
          />
        </div>
      </div>
    </Card>
  );
}

const ENTRY_ICON: Record<Entry["kind"], { icon: LucideIcon; tone: string }> = {
  DELIVERY: { icon: Bike, tone: "bg-trust/14 text-trust" },
  DELIVERY_REVERSAL: { icon: Undo2, tone: "bg-destructive/12 text-destructive" },
  WITHDRAWAL: { icon: ArrowUp, tone: "bg-primary/14 text-primary" },
  WITHDRAWAL_REVERSAL: { icon: RefreshCw, tone: "bg-blue-500/14 text-blue-600 dark:text-blue-400" },
  LOSS_CHARGE: { icon: Undo2, tone: "bg-destructive/12 text-destructive" },
};

const PROVIDER_LABEL: Record<string, string> = { MPESA: "M-Pesa", ORANGE: "Orange", AIRTEL: "Airtel" };

function entryTitle(item: Entry) {
  switch (item.kind) {
    case "DELIVERY":
      return item.courier ? `Course de ${item.courier}` : "Course livrée";
    case "DELIVERY_REVERSAL":
      return "Course remboursée au client";
    case "WITHDRAWAL":
      return `Retrait ${PROVIDER_LABEL[item.withdrawal?.provider ?? ""] ?? "Mobile Money"}`;
    case "WITHDRAWAL_REVERSAL":
      return "Retrait non envoyé, argent rendu";
    case "LOSS_CHARGE":
      return "Colis perdu ou abîmé";
  }
}

function entryFacts(item: Entry) {
  const facts: string[] = [];
  if (item.kind === "WITHDRAWAL" && item.withdrawal) {
    facts.push(item.withdrawal.phone);
    if (item.withdrawal.status === "PENDING") facts.push("en cours d’envoi");
    else if (item.withdrawal.status === "COMPLETED") facts.push("envoyé");
    if (item.withdrawal.feeCents > 0) {
      facts.push(`frais ${formatMoney(item.withdrawal.feeCents, item.currency)}`);
    }
  } else {
    if (item.orderRef) facts.push(`Commande ${item.orderRef}`);
    if (item.shop) facts.push(item.shop);
    if (item.commune) facts.push(item.commune);
  }
  facts.push(formatDayTime(item.createdAt));
  return facts.join(" · ");
}

function Entries({ companyId }: { companyId: string }) {
  const first = useResource(`company-entries:${companyId}`, () =>
    getJson<EntryPage>(`${base(companyId)}/wallet/entries?page=1`),
  );
  const [more, setMore] = useState<EntryPage[]>([]);
  const [busy, setBusy] = useState(false);

  if (first.loading) return <Loading />;
  if (!first.data) {
    return <ErrorState message={first.error ?? "Chargement impossible"} onRetry={first.retry} />;
  }
  const pages = [first.data, ...more];
  const last = pages[pages.length - 1];
  const items = pages.flatMap((page) => page.items);
  if (!items.length) {
    return (
      <EmptyState
        icon={ReceiptText}
        title="Aucun mouvement"
        body="Les courses payées et vos retraits apparaîtront ici."
      />
    );
  }

  async function loadMore() {
    setBusy(true);
    try {
      const next = await getJson<EntryPage>(
        `${base(companyId)}/wallet/entries?page=${last.page + 1}`,
      );
      setMore((prev) => [...prev, next]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Chargement impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="gap-0 py-1">
        {items.map((item, index) => {
          const { icon: Icon, tone } = ENTRY_ICON[item.kind];
          return (
            <div
              key={item.id}
              className={cn(
                "flex items-center gap-3 py-3",
                index > 0 && "border-t border-[rgba(127,127,140,0.22)]",
              )}
            >
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", tone)}>
                <Icon aria-hidden className="size-[17px]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-5 font-extrabold break-words">{entryTitle(item)}</p>
                <p className="text-xs leading-[17px] break-words text-muted-foreground">
                  {entryFacts(item)}
                </p>
              </div>
              <p
                className={cn(
                  "shrink-0 text-sm font-extrabold tabular-nums",
                  item.amountCents > 0 && "text-trust",
                )}
              >
                {item.amountCents > 0 ? "+" : "−"}
                {formatMoney(Math.abs(item.amountCents), item.currency)}
              </p>
            </div>
          );
        })}
      </Card>
      {last.hasMore ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadMore()}
          className="mx-auto inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-4 text-sm font-extrabold text-primary outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          Voir plus ({last.total - items.length})
        </button>
      ) : null}
    </>
  );
}

/** Retrait de l'argent de la société vers un numéro Mobile Money. */
function WithdrawSheet({
  wallet,
  balances,
  onClose,
  onDone,
}: {
  wallet: CompanyWalletData;
  /** Devises avec de l'argent. */
  balances: Money[];
  onClose: () => void;
  onDone: () => void;
}) {
  const amountId = useId();
  // L'opérateur n'envoie qu'en dollars et en francs congolais.
  const options = balances.filter((row) => row.currency === "USD" || row.currency === "CDF");
  const [currency, setCurrency] = useState(options[0]?.currency ?? "USD");
  const [amount, setAmount] = useState("");
  const [provider, setProvider] = useState<RailProvider>("MPESA");
  const [phone, setPhone] = useState(wallet.phone ?? "");
  const [busy, setBusy] = useState(false);
  useBackLevel(true, onClose, { busy });

  const available = options.find((row) => row.currency === currency)?.cents ?? 0;
  const value = Number.parseFloat(amount.replace(/\s/g, "").replace(",", "."));
  const cents = Number.isFinite(value) ? Math.round(value * 100) : 0;
  const fee = Math.floor((cents * wallet.withdrawFeeBps) / 10_000);
  const minimum = minCashMoveCents(currency);
  const problem =
    cents === 0
      ? null
      : cents < minimum
        ? `Minimum ${formatMoney(minimum, currency)}.`
        : cents > available
          ? `Le solde est de ${formatMoney(available, currency)}.`
          : null;
  const ready = cents > 0 && !problem && isValidContactPhone(phone);

  async function submit() {
    setBusy(true);
    const intent = `wdco:${wallet.company.id}:${cents}:${currency}:${provider}:${phone}`;
    const key = paymentIdempotencyKey(intent);
    try {
      const { res, data } = await fetchPaymentJson<{
        error?: string;
        withdrawal?: { status?: string };
      }>(`${base(wallet.company.id)}/withdraw`, {
        method: "POST",
        idempotencyKey: key,
        replayScope: "WITHDRAW",
        pin: { title: `Retrait vers ${phone}`, amounts: [{ currency, cents }] },
        body: JSON.stringify({
          amountCents: cents,
          currency,
          provider,
          phone,
          idempotencyKey: key,
        }),
      });
      if (!res.ok) {
        toast.error(data?.error ?? "Retrait impossible");
        setBusy(false);
        return;
      }
      clearPaymentIdempotencyKey(intent);
      const sent = formatMoney(cents - fee, currency);
      toast.success(
        data?.withdrawal?.status === "PENDING"
          ? `Envoi de ${sent} en cours`
          : `Retrait de ${sent} enregistré`,
      );
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Retrait interrompu");
      setBusy(false);
    }
  }

  if (!options.length) {
    return (
      <FormSheet
        title="Retirer"
        message="L’opérateur envoie l’argent en dollars ou en francs congolais. Ce solde n’est dans aucune des deux devises : contactez l’équipe Kuetu Shop."
        submitLabel="Compris"
        busy={false}
        canSubmit
        onClose={onClose}
        onSubmit={onClose}
      >
        {null}
      </FormSheet>
    );
  }

  return (
    <FormSheet
      title="Retirer"
      message={`Solde de ${wallet.company.name} : ${formatMoney(available, currency)}`}
      submitLabel="Retirer"
      busy={busy}
      canSubmit={ready}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {options.length > 1 ? (
        <Chips
          label="Devise"
          options={options.map((row) => ({
            key: row.currency,
            label: formatMoney(row.cents, row.currency),
          }))}
          value={currency}
          onChange={setCurrency}
        />
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={amountId}>Somme à retirer</Label>
        <Input
          id={amountId}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={problem ? true : undefined}
          className="h-12 rounded-xl text-base"
        />
        <p
          className={cn(
            "text-xs leading-[17px]",
            problem ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {problem ??
            (cents > 0
              ? fee > 0
                ? `Frais ${formatMoney(fee, currency)}. Vous recevez ${formatMoney(cents - fee, currency)}.`
                : `Vous recevez ${formatMoney(cents, currency)}.`
              : `Disponible : ${formatMoney(available, currency)}.`)}
        </p>
      </div>
      <Chips label="Réseau Mobile Money" options={PROVIDERS} value={provider} onChange={setProvider} wrap />
      <PhoneField
        id="company-payout-phone"
        label="Numéro qui reçoit l’argent"
        value={phone}
        onChange={setPhone}
      />
    </FormSheet>
  );
}
