"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { History, Rocket, Save, Settings2 } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { formatMoney } from "@/lib/utils";
import { PageLoader } from "@/components/page-loader";
import { useLeaveGuard, usePageBack } from "@/components/back-nav-context";

type Config = Record<string, number | boolean>;

type Campaign = {
  id: string;
  productTitle: string;
  shopName: string;
  zone: string;
  status: string;
  statusReason: string | null;
  currency: string;
  budgetCents: number;
  goal: number;
  priority: number;
  endsAt: string;
  measured: { impressions: number; reach: number; clicks: number; orders: number; progressPct: number; opportunities: number };
  estimate: { behind: boolean; onTrack: boolean; projectedPct: number };
  timeElapsedPct: number;
};

type AdminData = {
  campaigns: Campaign[];
  underperforming: number;
  totals: { status: string; count: number; impressions: number; opportunities: number; clicks: number; budgetCents: number }[];
  zones: { city: string | null; commune: string | null; campaigns: number; impressions: number }[];
  config: Config;
  defaults: Config;
  history: { version: number; values: Config; changedBy: string | null; reason: string | null; createdAt: string }[];
};

/** Réglages modifiables, groupés (libellés lisibles, bornes du schéma serveur). */
const GROUPS: { title: string; fields: { key: string; label: string; step?: number }[] }[] = [
  {
    title: "Réapparition dans le fil",
    fields: [
      { key: "reappearMin", label: "Écart minimal (contenus parcourus)" },
      { key: "reappearMax", label: "Écart maximal (contenus parcourus)" },
      { key: "firstSlot", label: "Première carte sponsorisée (position)" },
      { key: "slotEvery", label: "Une carte sponsorisée au plus toutes les N cartes" },
      { key: "maxPerPage", label: "Cartes sponsorisées max par page" },
    ],
  },
  {
    title: "Fréquence par client et par campagne",
    fields: [
      { key: "maxServedPerDay", label: "Apparitions max / jour" },
      { key: "maxImpressionsPerDay", label: "Impressions comptées max / jour" },
      { key: "maxImpressionsTotal", label: "Impressions comptées max (total)" },
    ],
  },
  {
    title: "Impression visible",
    fields: [
      { key: "impressionMinRatioPct", label: "Part visible minimale (%)" },
      { key: "impressionMinMs", label: "Durée minimale (ms)" },
      { key: "tokenTtlHours", label: "Validité d'un placement (h)" },
    ],
  },
  {
    title: "Pacing et objectif",
    fields: [
      { key: "goalPerDay", label: "Objectif estimé / jour / zone (impressions)" },
      { key: "pacingBehindBoost", label: "Accélération si en retard (×)", step: 0.1 },
      { key: "pacingAheadSlow", label: "Ralentissement si en avance (×)", step: 0.05 },
      { key: "pacingFarAheadSlow", label: "Ralentissement si très en avance (×)", step: 0.01 },
      { key: "stopOnGoal", label: "Arrêt automatique à l'objectif" },
    ],
  },
  {
    title: "Ciblage géographique",
    fields: [
      { key: "geoFallback", label: "Élargissement de secours (même ville)" },
      { key: "fallbackBehindRatio", label: "…si rythme < (ratio)", step: 0.05 },
      { key: "fallbackAfterElapsed", label: "…après (part de la durée)", step: 0.05 },
    ],
  },
  {
    title: "Attribution des achats",
    fields: [
      { key: "clickWindowDays", label: "Fenêtre après clic (jours)" },
      { key: "viewWindowHours", label: "Fenêtre après vue (heures)" },
      { key: "viewAttribution", label: "Attribuer aussi après simple vue" },
    ],
  },
  {
    title: "Anti-abus et conservation",
    fields: [
      { key: "maxEventsPerHour", label: "Événements max / visiteur / heure" },
      { key: "maxClicksPerDay", label: "Clics comptés max / jour / campagne" },
      { key: "retentionDays", label: "Conservation des événements bruts (jours)" },
    ],
  },
];

const FILTERS = [
  { key: "active", label: "Actives" },
  { key: "suspended", label: "Suspendues" },
  { key: "ended", label: "Terminées" },
] as const;

export default function BoostAdminPage() {
  const { data: session, isPending } = authClient.useSession();
  usePageBack({ fallbackHref: "/shops" });
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("active");
  const [data, setData] = useState<AdminData | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<Config>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchJson<AdminData>(`/api/admin/boost?filter=${filter}`).then(({ res, data: json }) => {
        if (res.status === 403) {
          setAllowed(false);
          return;
        }
        setAllowed(true);
        if (json) {
          setData(json);
          setDraft(json.config);
        }
      }),
    [filter],
  );

  useEffect(() => {
    if (!session) return;
    // L'état n'est posé qu'à la réponse du serveur.
    void fetchJson<AdminData>(`/api/admin/boost?filter=${filter}`).then(({ res, data: json }) => {
      if (res.status === 403) {
        setAllowed(false);
        return;
      }
      setAllowed(true);
      if (json) {
        setData(json);
        setDraft(json.config);
      }
    });
  }, [session, filter]);

  const changed = useMemo(
    () =>
      data
        ? Object.keys(draft).filter((k) => draft[k] !== data.config[k])
        : [],
    [draft, data],
  );
  useLeaveGuard({ dirty: changed.length > 0, busy: saving });

  async function save() {
    if (!changed.length) return;
    setSaving(true);
    setMessage(null);
    const values = Object.fromEntries(changed.map((k) => [k, draft[k]]));
    const { res, data: json } = await fetchJson<{ version?: number; error?: string }>(
      "/api/admin/boost",
      { method: "PATCH", body: JSON.stringify({ values, reason: reason || undefined }) },
    );
    setSaving(false);
    if (!res.ok) {
      setMessage(json?.error ?? "Enregistrement impossible");
      return;
    }
    setReason("");
    setMessage(`Version ${json?.version} enregistrée (appliquée en moins d'une minute).`);
    void load();
  }

  async function act(boostId: string, action: string, priority?: number) {
    if (action === "suspend" && !(await askConfirm({ title: "Suspendre cette mise en avant ?", confirmLabel: "Suspendre" }))) return;
    await fetchJson("/api/admin/boost", {
      method: "POST",
      body: JSON.stringify({ boostId, action, priority }),
    });
    void load();
  }

  if (isPending || (session && allowed === null)) return <PageLoader />;
  if (!session || allowed === false) {
    return <p className="px-4 py-12 text-center text-sm text-muted-foreground">Réservé à l’owner Kuetu Shop.</p>;
  }
  if (!data) return <PageLoader />;

  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-5">
      <div>
        <h1 className="flex items-center gap-2 font-heading text-xl font-bold">
          <Rocket className="size-5 text-primary" /> ShopBoost — supervision
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Impressions = cartes réellement visibles. Opportunités = placements servis par le fil.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {data.totals.map((t) => (
          <div key={t.status} className="rounded-2xl border border-border bg-surface p-3">
            <p className="font-heading text-base font-extrabold">{t.count}</p>
            <p className="text-[10px] font-semibold uppercase text-muted-foreground">{t.status}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.impressions.toLocaleString("fr-FR")} impr. · {t.opportunities.toLocaleString("fr-FR")} opp.
            </p>
          </div>
        ))}
        <div className="rounded-2xl border border-amber-400/50 bg-surface p-3">
          <p className="font-heading text-base font-extrabold text-amber-500">{data.underperforming}</p>
          <p className="text-[10px] font-semibold uppercase text-muted-foreground">Sous-performantes</p>
          <p className="text-[10px] text-muted-foreground">en retard sur leur rythme</p>
        </div>
      </div>

      <section className="rounded-2xl border border-border bg-surface p-4">
        <div className="mb-3 flex gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`rounded-full px-3 py-1 text-xs font-bold ${filter === f.key ? "bg-primary text-primary-foreground" : "bg-muted"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1">Article · Business</th>
                <th>Zone</th>
                <th>Progression</th>
                <th>Rythme</th>
                <th>Budget</th>
                <th>Priorité</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.id} className="border-t border-border align-top">
                  <td className="py-2 pr-2">
                    <p className="font-semibold">{c.productTitle}</p>
                    <p className="text-muted-foreground">{c.shopName}</p>
                  </td>
                  <td className="pr-2">{c.zone}</td>
                  <td className="pr-2">
                    {c.measured.impressions.toLocaleString("fr-FR")} / {c.goal.toLocaleString("fr-FR")} ({Math.round(c.measured.progressPct)} %)
                    <div className="mt-1 h-1.5 w-24 overflow-hidden rounded bg-muted">
                      <div className="h-1.5 bg-trust" style={{ width: `${Math.min(100, c.measured.progressPct)}%` }} />
                    </div>
                  </td>
                  <td className={`pr-2 ${c.estimate.behind ? "text-amber-500" : "text-trust"}`}>
                    {c.status !== "ACTIVE" ? c.statusReason ?? c.status : c.estimate.behind ? "en retard" : c.estimate.onTrack ? "à l'heure" : "lent"}
                    <p className="text-muted-foreground">temps {Math.round(c.timeElapsedPct)} %</p>
                  </td>
                  <td className="pr-2">{formatMoney(c.budgetCents, c.currency)}</td>
                  <td className="pr-2">
                    <select
                      value={String(c.priority)}
                      disabled={c.status === "COMPLETED"}
                      onChange={(e) => void act(c.id, "priority", Number(e.target.value))}
                      className="rounded border border-border bg-background px-1 py-0.5"
                    >
                      {[0.5, 1, 1.5, 2, 3].map((p) => (
                        <option key={p} value={String(p)}>{p}×</option>
                      ))}
                    </select>
                  </td>
                  <td className="space-x-1 whitespace-nowrap">
                    {c.status === "ACTIVE" ? (
                      <>
                        <button type="button" className="text-primary" onClick={() => void act(c.id, "pause")}>Pause</button>
                        <button type="button" className="text-destructive" onClick={() => void act(c.id, "suspend")}>Suspendre</button>
                      </>
                    ) : c.status !== "COMPLETED" ? (
                      <button type="button" className="text-trust" onClick={() => void act(c.id, "resume")}>Reprendre</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.campaigns.length ? <p className="py-4 text-center text-xs text-muted-foreground">Aucune campagne.</p> : null}
        </div>
      </section>

      {data.zones.length ? (
        <section className="rounded-2xl border border-border bg-surface p-4">
          <p className="mb-2 text-xs font-bold">Zones ciblées (campagnes actives)</p>
          <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
            {data.zones.map((z) => (
              <li key={`${z.city}-${z.commune}`} className="flex justify-between">
                <span>{[z.city, z.commune].filter(Boolean).join(" · ") || "Toutes zones"}</span>
                <span className="text-muted-foreground">{z.campaigns} camp. · {z.impressions.toLocaleString("fr-FR")} impr.</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-2xl border border-border bg-surface p-4">
        <p className="mb-3 flex items-center gap-1.5 text-sm font-bold">
          <Settings2 className="size-4" /> Réglages du moteur
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <div key={g.title} className="space-y-2">
              <p className="text-xs font-bold text-muted-foreground">{g.title}</p>
              {g.fields.map((f) => {
                const value = draft[f.key];
                const dirty = data.config[f.key] !== value;
                return (
                  <label key={f.key} className="flex items-center justify-between gap-2 text-xs">
                    <span className={dirty ? "font-bold text-primary" : ""}>{f.label}</span>
                    {typeof value === "boolean" ? (
                      <input
                        type="checkbox"
                        checked={value}
                        onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.checked }))}
                      />
                    ) : (
                      <input
                        type="number"
                        step={f.step ?? 1}
                        value={String(value ?? "")}
                        onChange={(e) => setDraft((d) => ({ ...d, [f.key]: Number(e.target.value) }))}
                        className="w-24 rounded border border-border bg-background px-2 py-1 text-right"
                      />
                    )}
                  </label>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Motif du changement (historique)"
            className="min-w-56 flex-1 rounded border border-border bg-background px-2 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={!changed.length || saving}
            onClick={() => void save()}
            className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            <Save className="size-3.5" /> Enregistrer {changed.length ? `(${changed.length})` : ""}
          </button>
          <button
            type="button"
            onClick={() => setDraft(data.defaults)}
            className="rounded-full bg-muted px-3 py-1.5 text-xs"
          >
            Valeurs par défaut
          </button>
        </div>
        {message ? <p className="mt-2 text-xs text-muted-foreground">{message}</p> : null}
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4">
        <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
          <History className="size-4" /> Historique des réglages
        </p>
        {!data.history.length ? (
          <p className="text-xs text-muted-foreground">Aucune modification : valeurs par défaut en vigueur.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {data.history.map((h, i) => {
              const prev = data.history[i + 1]?.values ?? data.defaults;
              const diff = Object.keys(h.values).filter((k) => h.values[k] !== prev[k]);
              return (
                <li key={h.version} className="border-t border-border pt-2">
                  <p className="font-semibold">
                    v{h.version} · {new Date(h.createdAt).toLocaleString("fr-FR")} · {h.changedBy ?? "—"}
                  </p>
                  {h.reason ? <p className="text-muted-foreground">{h.reason}</p> : null}
                  <p className="text-muted-foreground">
                    {diff.length
                      ? diff.map((k) => `${k} : ${String(prev[k])} → ${String(h.values[k])}`).join(" · ")
                      : "aucun écart"}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
