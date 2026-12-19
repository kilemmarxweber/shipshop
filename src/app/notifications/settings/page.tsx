"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Clock,
  Eye,
  Flame,
  Loader2,
  Megaphone,
  MessageCircle,
  Package,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  Truck,
} from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { fetchJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import { usePageBack } from "@/components/back-nav-context";
import { useI18n } from "@/components/i18n-provider";
import { PageLoader } from "@/components/page-loader";

type Prefs = {
  enabled: boolean;
  messages: boolean;
  orders: boolean;
  delivery: boolean;
  followedShops: boolean;
  promotions: boolean;
  sponsored: boolean;
  recommendations: boolean;
  shopStreak: boolean;
  messagePreview: boolean;
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string;
  dailyLimit: number;
};

type BoolKey = {
  [K in keyof Prefs]: Prefs[K] extends boolean ? K : never;
}[keyof Prefs];

const LIMITS = [3, 5, 8, 12, 20, 50];

export default function NotificationSettingsPage() {
  const { t } = useI18n();
  const { data: session, isPending } = authClient.useSession();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [saving, setSaving] = useState(false);
  const saveSeq = useRef(0);

  usePageBack({ fallbackHref: "/profile/settings" });

  useEffect(() => {
    if (!session) return;
    let alive = true;
    void fetchJson<{ preferences?: Prefs }>("/api/notify/preferences", { cache: "no-store" }).then(
      ({ data }) => {
        if (alive && data?.preferences) setPrefs(data.preferences);
      },
    );
    return () => {
      alive = false;
    };
  }, [session]);

  /** Enregistrement immédiat (optimiste), annulé si le serveur refuse. */
  async function save(patch: Partial<Prefs>) {
    if (!prefs) return;
    const previous = prefs;
    const seq = ++saveSeq.current;
    setPrefs({ ...prefs, ...patch });
    setSaving(true);
    const { res, data } = await fetchJson<{ preferences?: Prefs; error?: string }>(
      "/api/notify/preferences",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    if (seq !== saveSeq.current) return;
    setSaving(false);
    if (!res.ok || !data?.preferences) {
      setPrefs(previous);
      toast.error(data?.error ?? t("notifPrefs.saveError"));
      return;
    }
    setPrefs(data.preferences);
  }

  if (!isPending && !session) {
    return (
      <div className="px-5 py-16 text-center">
        <Link href="/auth/login" className="text-sm text-primary">
          Connexion
        </Link>
      </div>
    );
  }
  if (!prefs) return <PageLoader />;

  const categories: { key: BoolKey; Icon: typeof Bell; label: string; hint: string; disabled?: boolean }[] = [
    { key: "messages", Icon: MessageCircle, label: t("notifPrefs.messages"), hint: t("notifPrefs.messagesHint") },
    { key: "orders", Icon: Package, label: t("notifPrefs.orders"), hint: t("notifPrefs.ordersHint") },
    { key: "delivery", Icon: Truck, label: t("notifPrefs.delivery"), hint: t("notifPrefs.deliveryHint") },
    { key: "followedShops", Icon: Store, label: t("notifPrefs.followedShops"), hint: t("notifPrefs.followedShopsHint") },
    { key: "promotions", Icon: Tag, label: t("notifPrefs.promotions"), hint: t("notifPrefs.promotionsHint") },
    {
      key: "sponsored",
      Icon: Megaphone,
      label: t("notifPrefs.sponsored"),
      hint: t("notifPrefs.sponsoredHint"),
      disabled: !prefs.promotions,
    },
    { key: "recommendations", Icon: Sparkles, label: t("notifPrefs.recommendations"), hint: t("notifPrefs.recommendationsHint") },
    { key: "shopStreak", Icon: Flame, label: t("notifPrefs.shopStreak"), hint: t("notifPrefs.shopStreakHint") },
  ];
  const quietOn = prefs.quietStart != null && prefs.quietEnd != null;

  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-0">
      <div className="mb-4 flex items-center gap-2">
        <h1 className="font-heading text-lg font-bold">{t("notifPrefs.title")}</h1>
        {saving && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="…" />}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">{t("notifPrefs.intro")}</p>

      <div className="mb-5 flex items-start gap-3 rounded-2xl border border-trust/30 bg-trust/10 px-3 py-3 text-xs">
        <Smartphone className="mt-0.5 size-4 shrink-0 text-trust" />
        <span>{t("notifPrefs.appHint")}</span>
      </div>

      <Section title={t("notifPrefs.sectionPhone")}>
        <ToggleRow
          Icon={Bell}
          label={t("notifPrefs.all")}
          hint={t("notifPrefs.allHint")}
          checked={prefs.enabled}
          onChange={(v) => void save({ enabled: v })}
        />
      </Section>

      <Section title={t("notifPrefs.sectionCategories")}>
        {categories.map(({ key, Icon, label, hint, disabled }) => (
          <ToggleRow
            key={key}
            Icon={Icon}
            label={label}
            hint={hint}
            checked={prefs.enabled && prefs[key] && !disabled}
            disabled={disabled || !prefs.enabled}
            onChange={(v) => void save({ [key]: v })}
          />
        ))}
        <ToggleRow
          Icon={ShieldCheck}
          label={t("notifPrefs.security")}
          hint={t("notifPrefs.securityHint")}
          checked
          disabled
          onChange={() => undefined}
        />
      </Section>

      <Section title={t("notifPrefs.sectionPrivacy")}>
        <ToggleRow
          Icon={Eye}
          label={t("notifPrefs.messagePreview")}
          hint={t("notifPrefs.messagePreviewHint")}
          checked={prefs.messagePreview}
          onChange={(v) => void save({ messagePreview: v })}
        />
      </Section>

      <Section title={t("notifPrefs.sectionQuiet")}>
        <ToggleRow
          Icon={Clock}
          label={t("notifPrefs.quietHours")}
          hint={t("notifPrefs.quietHint")}
          checked={quietOn}
          onChange={(v) =>
            void save(v ? { quietStart: "22:00", quietEnd: "07:00" } : { quietStart: null, quietEnd: null })
          }
        />
        {quietOn && (
          <div className="grid grid-cols-2 gap-3 px-3 pb-3">
            <TimeField
              label={t("notifPrefs.from")}
              value={prefs.quietStart!}
              onChange={(v) => void save({ quietStart: v, quietEnd: prefs.quietEnd })}
            />
            <TimeField
              label={t("notifPrefs.to")}
              value={prefs.quietEnd!}
              onChange={(v) => void save({ quietStart: prefs.quietStart, quietEnd: v })}
            />
          </div>
        )}
        <div className="flex items-center gap-3 px-3 py-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
            <Bell className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{t("notifPrefs.dailyLimit")}</span>
            <span className="block text-xs text-muted-foreground">{t("notifPrefs.dailyLimitHint")}</span>
          </span>
          <select
            value={prefs.dailyLimit}
            onChange={(e) => void save({ dailyLimit: Number(e.target.value) })}
            className="h-9 rounded-lg border border-border bg-background px-2 text-sm font-semibold"
            aria-label={t("notifPrefs.dailyLimit")}
          >
            {(LIMITS.includes(prefs.dailyLimit) ? LIMITS : [...LIMITS, prefs.dailyLimit].sort((a, b) => a - b)).map(
              (n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ),
            )}
          </select>
        </div>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
        {children}
      </div>
    </section>
  );
}

function ToggleRow({
  Icon,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  Icon: typeof Bell;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex items-center gap-3 px-3 py-3",
        disabled ? "opacity-60" : "cursor-pointer hover:bg-muted/40",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full",
          checked ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed",
          checked ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
            checked && "translate-x-5",
          )}
        />
      </button>
    </label>
  );
}

function TimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
      {label}
      <input
        type="time"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="h-10 rounded-lg border border-border bg-background px-2 text-sm font-semibold text-foreground"
      />
    </label>
  );
}
