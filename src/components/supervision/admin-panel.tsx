"use client";

import { useBackLevel } from "@/components/back-nav-context";
import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { button, card, Chips, field, primary, when } from "@/components/supervision/ui";

const API = "/api/admin/supervision";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Lecture d'une vue et envoi d'une opération, avec message d'erreur. */
function useView(query: string) {
  const [view, setView] = useState<{ query: string; data: Json | null }>({ query, data: null });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Les données d'une autre vue ne s'affichent jamais pendant le chargement.
  const data = view.query === query ? view.data : null;
  const load = useCallback(
    () =>
      fetchJson<Json>(`${API}?${query}`, { credentials: "include" }).then(({ res, data: body }) => {
        if (res.ok) setView({ query, data: body });
        setError(res.ok ? null : (body?.error ?? "Chargement impossible"));
      }),
    [query],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (payload: Json) => {
    setBusy(true);
    const { res, data: body } = await fetchJson<Json>(API, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setBusy(false);
    setError(res.ok ? null : (body?.error ?? "Action impossible"));
    if (res.ok) await load();
    return res.ok;
  };
  return { data, error, busy, send };
}

const State = ({ error, loading }: { error: string | null; loading: boolean }) =>
  error ? <p role="alert" className="text-sm text-destructive">{error}</p> : loading ? <p className="text-sm text-muted-foreground">Chargement…</p> : null;

const rate = (value: number | null) => (value === null ? "—" : `${value} %`);
const mins = (value: number | null) => (value === null ? "—" : `${value} min`);

const COLUMNS: [string, (row: Json) => string | number][] = [
  ["Attribuées", (r) => r.assigned], ["Acceptées", (r) => r.accepted], ["Récupérées", (r) => r.pickedUp], ["Livrées", (r) => r.delivered],
  ["À l'heure", (r) => `${rate(r.onTimeRate)} (${r.onTime}/${r.timed})`], ["Retard moyen", (r) => mins(r.avgLateMinutes)], ["Retards importants", (r) => r.majorLate],
  ["En retard maintenant", (r) => r.lateOpen], ["Retirées avant collecte", (r) => r.withdrawn], ["Échecs", (r) => r.failed],
  ["Récupérées non livrées", (r) => r.pickedNotDelivered], ["Transférées", (r) => r.transferred], ["Annulées", (r) => r.cancelled],
];
const EXTRA: typeof COLUMNS = [["Refusées", (r) => r.refused], ["Incidents", (r) => r.incidents], ["Plaintes", (r) => r.complaints], ["Plaintes ouvertes", (r) => r.openComplaints]];

function Table({ title, rows, columns }: { title: string; rows: Json[]; columns: typeof COLUMNS }) {
  return (
    <section className={card}>
      <h2 className="mb-2 text-sm font-bold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Aucune course sur la période.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left text-xs">
            <thead>
              <tr>
                <th className="py-1 pr-3">Nom</th>
                {columns.map(([label]) => <th key={label} className="pr-3 font-medium text-muted-foreground">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id ?? row.name} className="border-t border-border">
                  <th className="py-1.5 pr-3">{row.name}{row.company ? <span className="font-normal text-muted-foreground"> · {row.company}</span> : null}</th>
                  {columns.map(([label, value]) => <td key={label} className="pr-3 tabular-nums">{value(row)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Dashboard() {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const view = useView(`view=dashboard&days=${days}`);
  const [companyId, setCompanyId] = useState("");
  const [kind, setKind] = useState("EXPLANATION_REQUEST");
  const [reason, setReason] = useState("");
  const data = view.data;
  return (
    <div className="space-y-3">
      <Chips label="Période" options={[["7", "7 jours"], ["30", "30 jours"], ["90", "90 jours"]] as const} value={days} onChange={setDays} />
      <State error={view.error} loading={!data} />
      {data ? (
        <>
          {data.truncated ? <p className="text-xs text-destructive">Période trop large : résultats partiels.</p> : null}
          <p className="text-xs text-muted-foreground">« À l&apos;heure » compare la remise à l&apos;échéance figée à l&apos;attribution. Les courses sans échéance (anciennes) n&apos;y comptent pas.</p>
          <Table title="Toutes les courses" rows={[{ name: "Total", ...data.total }]} columns={COLUMNS} />
          <Table title="Par société" rows={data.companies} columns={[...COLUMNS, ...EXTRA]} />
          <Table title="Par ville" rows={data.cities} columns={COLUMNS} />
          <Table title="Par commune" rows={data.zones} columns={COLUMNS} />
          <Table title="Par livreur" rows={data.couriers} columns={COLUMNS} />
          <form
            className={`${card} space-y-2`}
            onSubmit={async (event) => {
              event.preventDefault();
              if (await view.send({ op: "request", companyId, kind, reason })) setReason("");
            }}
          >
            <h2 className="text-sm font-bold">Écrire à une société</h2>
            <select aria-label="Société" className={field} value={companyId} onChange={(e) => setCompanyId(e.target.value)} required>
              <option value="">Choisir la société</option>
              {data.partners.map((p: Json) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select aria-label="Type" className={field} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="EXPLANATION_REQUEST">Demander une explication</option>
              <option value="PLAN_REQUEST">Exiger un plan de résolution</option>
              <option value="WARNING">Avertissement (contestable)</option>
              <option value="NOTE">Note interne</option>
            </select>
            <textarea aria-label="Message" className={field} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Faits constatés, dates, commandes concernées" required minLength={5} />
            <button type="submit" className={primary} disabled={view.busy}>Envoyer</button>
          </form>
        </>
      ) : null}
    </div>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">{label}</span><span className="text-right font-medium">{value}</span></div>
);

function Block({ title, empty, children }: { title: string; empty: boolean; children: React.ReactNode }) {
  return (
    <section className={card}>
      <h3 className="mb-1.5 text-sm font-bold">{title}</h3>
      {empty ? <p className="text-xs text-muted-foreground">Rien à afficher.</p> : <ul className="space-y-1.5 text-xs">{children}</ul>}
    </section>
  );
}

function Dossier({ id, onBack }: { id: string; onBack: () => void }) {
  useBackLevel(true, onBack);
  const view = useView(`view=dossier&id=${encodeURIComponent(id)}`);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const d = view.data;
  return (
    <div className="space-y-3">
      <button type="button" className={button} onClick={onBack}>← Plaintes</button>
      <State error={view.error} loading={!d} />
      {d ? (
        <>
          <section className={card}>
            <h2 className="text-sm font-bold">{d.complaint.reasonLabel} · {d.complaint.statusLabel}</h2>
            <p className="my-1.5 text-sm">{d.complaint.description}</p>
            <Line label="Commande" value={`${d.order.reference} · ${d.order.title}`} />
            <Line label="Boutique" value={d.order.shop} />
            <Line label="Client" value={[d.order.buyer.name, d.order.buyer.phone].filter(Boolean).join(" · ")} />
            <Line label="Société" value={d.complaint.company ?? "—"} />
            <Line label="Livreur" value={d.order.courier ? `${d.order.courier.name} · ${d.order.courier.phone}` : "—"} />
            {d.complaint.partnerReply ? <p className="mt-2 text-xs">Réponse de la société : {d.complaint.partnerReply}</p> : null}
            {d.complaint.resolution ? <p className="mt-2 text-xs">Décision : {d.complaint.resolution}</p> : null}
          </section>
          <form
            className={`${card} space-y-2`}
            onSubmit={async (event) => {
              event.preventDefault();
              if (await view.send({ op: "complaint", id, status, note })) {
                setStatus("");
                setNote("");
              }
            }}
          >
            <h3 className="text-sm font-bold">Faire avancer la plainte</h3>
            <select aria-label="Nouveau statut" className={field} value={status} onChange={(e) => setStatus(e.target.value)} required>
              <option value="">Nouveau statut</option>
              {d.statuses.map((s: Json) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <textarea aria-label="Motif" className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Motif ou décision" required minLength={5} />
            <button type="submit" className={primary} disabled={view.busy}>Enregistrer</button>
            <a className={`${button} ml-2`} href="/shops/admin/delivery">Réaffecter la course</a>
          </form>
          <section className={card}>
            <h3 className="mb-1.5 text-sm font-bold">Délais</h3>
            <Line label="Payée" value={when(d.order.paidAt)} />
            <Line label="Acceptée" value={when(d.order.acceptedAt)} />
            <Line label="Récupérée" value={when(d.order.pickedUpAt)} />
            <Line label="Heure promise au départ" value={when(d.order.promisedAt)} />
            <Line label="Échéance figée" value={when(d.order.dueAt)} />
            <Line label="Estimation actuelle" value={when(d.order.etaAt)} />
            <Line label="Livrée" value={when(d.order.deliveredAt)} />
            <Line label="Dernière position" value={d.position ? `${d.position.lat.toFixed(4)}, ${d.position.lng.toFixed(4)} · ${when(d.position.at)}` : "—"} />
          </section>
          <Block title="Heures annoncées successives" empty={!d.etaHistory.length}>
            {d.etaHistory.map((row: Json) => (
              <li key={row.id}>{when(row.createdAt)} : arrivée prévue {when(row.etaAt)} ({row.reason === "INITIAL" ? "première annonce" : row.reason === "COURIER_CHANGED" ? "changement de livreur" : "recalcul"})</li>
            ))}
          </Block>
          <Block title="Livreurs successifs" empty={!d.assignments.length}>
            {d.assignments.map((row: Json) => (
              <li key={row.id}>{row.courierName} · {row.company ?? "sans société"} · {when(row.startedAt)} → {row.endedAt ? when(row.endedAt) : "en cours"} {row.endReason ? `(${row.endReason})` : ""}</li>
            ))}
          </Block>
          <Block title="Chronologie" empty={!d.events.length}>
            {d.events.map((row: Json) => <li key={row.id}>{when(row.at)} : {row.note ?? row.status}{row.by ? ` · ${row.by}` : ""}</li>)}
          </Block>
          <Block title="Preuves et incidents" empty={!d.proofs.length && !d.incidents.length}>
            {d.proofs.map((row: Json) => (
              <li key={row.id}>{when(row.createdAt)} : {row.kind}{row.note ? ` · ${row.note}` : ""}{row.url ? <> · <a className="text-primary underline" href={row.url} target="_blank" rel="noreferrer">voir</a></> : null}</li>
            ))}
            {d.incidents.map((row: Json) => <li key={row.id}>{when(row.createdAt)} : incident {row.type}{row.note ? ` · ${row.note}` : ""}</li>)}
          </Block>
          <Block title="Messages de livraison (lecture seule)" empty={!d.messages.length}>
            {d.messages.map((row: Json) => <li key={row.id}>{when(row.at)} · {row.from} : {row.body}</li>)}
          </Block>
          <Block title="Interventions" empty={!d.actions.length}>
            {d.actions.map((row: Json) => <li key={row.id}>{when(row.at)} · {row.by} · {row.kindLabel} : {row.reason}</li>)}
          </Block>
        </>
      ) : null}
    </div>
  );
}

const OPEN_CLOSED = [["open", "À traiter"], ["closed", "Closes"]] as const;

function Complaints() {
  const [tab, setTab] = useState<"open" | "closed">("open");
  const [selected, setSelected] = useState<string | null>(null);
  if (selected) return <Dossier id={selected} onBack={() => setSelected(null)} />;
  return (
    <div className="space-y-3">
      <Chips label="Plaintes" options={OPEN_CLOSED} value={tab} onChange={setTab} />
      <ComplaintList key={tab} tab={tab} onOpen={setSelected} />
    </div>
  );
}

function ComplaintList({ tab, onOpen }: { tab: string; onOpen: (id: string) => void }) {
  const view = useView(`view=complaints&tab=${tab}`);
  return (
    <>
      <State error={view.error} loading={!view.data} />
      {view.data?.complaints.length === 0 ? <p className="text-sm text-muted-foreground">Aucune plainte.</p> : null}
      {view.data?.complaints.map((row: Json) => (
        <button key={row.id} type="button" onClick={() => onOpen(row.id)} className={`${card} block w-full text-left`}>
          <p className="text-sm font-bold">{row.reasonLabel} {row.escalated ? <span className="text-destructive">· sans réponse</span> : null}</p>
          <p className="text-xs text-muted-foreground">{row.reference} · {row.title} · {row.shop} · {row.company ?? "sans société"}</p>
          <p className="text-xs">{row.statusLabel} · {when(row.createdAt)}</p>
        </button>
      ))}
    </>
  );
}

function Incidents() {
  const [tab, setTab] = useState<"open" | "closed">("open");
  return (
    <div className="space-y-3">
      <Chips label="Incidents" options={[["open", "Ouverts"], ["closed", "Clos"]] as const} value={tab} onChange={setTab} />
      <IncidentList key={tab} tab={tab} />
    </div>
  );
}

function IncidentList({ tab }: { tab: string }) {
  const view = useView(`view=incidents&tab=${tab}`);
  return (
    <>
      <State error={view.error} loading={!view.data} />
      {view.data?.incidents.length === 0 ? <p className="text-sm text-muted-foreground">Aucun incident.</p> : null}
      {view.data?.incidents.map((row: Json) => (
        <div key={row.id} className={card}>
          <p className="text-sm font-bold">{row.type} · {row.reference}</p>
          <p className="text-xs text-muted-foreground">{row.title} · {row.courier ?? "sans livreur"} · {row.company ?? "sans société"} · {when(row.createdAt)}</p>
          {row.note ? <p className="mt-1 text-xs">{row.note}</p> : null}
          {row.resolvedAt ? <p className="mt-1 text-xs">Clos le {when(row.resolvedAt)}</p> : <Answer label="Clore l'incident" busy={view.busy} onSend={(note) => view.send({ op: "closeIncident", id: row.id, note })} />}
        </div>
      ))}
    </>
  );
}

export function Answer({ label, busy, onSend }: { label: string; busy: boolean; onSend: (text: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  return (
    <form
      className="mt-2 flex flex-wrap gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void onSend(text);
      }}
    >
      <input aria-label={label} className={`${field} min-w-0 flex-1`} value={text} onChange={(e) => setText(e.target.value)} placeholder={label} required minLength={5} />
      <button type="submit" className={button} disabled={busy}>{label}</button>
    </form>
  );
}

function Journal() {
  const view = useView("view=actions");
  return (
    <div className="space-y-2">
      <State error={view.error} loading={!view.data} />
      {view.data?.actions.length === 0 ? <p className="text-sm text-muted-foreground">Aucune intervention.</p> : null}
      {view.data?.actions.map((row: Json) => (
        <div key={row.id} className={card}>
          <p className="text-sm font-bold">{row.kindLabel}{row.company ? ` · ${row.company}` : ""}</p>
          <p className="text-xs text-muted-foreground">{when(row.at)} · {row.by}{row.orderId ? ` · commande ${row.orderId.slice(-8).toUpperCase()}` : ""}</p>
          <p className="mt-1 text-xs">{row.reason}</p>
          {row.details?.from || row.details?.to ? <p className="text-xs">{row.details.from ?? "—"} → {row.details.to ?? "—"}</p> : null}
          {row.response ? <p className="mt-1 text-xs">Réponse : {row.response}</p> : null}
          {row.contest ? <p className="mt-1 text-xs">Contestation : {row.contest}</p> : null}
          {row.contestDecision ? <p className="text-xs">Décision : {row.contestDecision}</p> : null}
          {row.contest && !row.contestDecision ? <Answer label="Trancher" busy={view.busy} onSend={(note) => view.send({ op: "decideContest", id: row.id, note })} /> : null}
        </div>
      ))}
    </div>
  );
}

const SETTINGS: [string, string][] = [
  ["graceMinutes", "Marge ajoutée à la première estimation (min)"],
  ["lateAlertMinutes", "Alerte de retard après l'échéance (min)"],
  ["majorLateMinutes", "Retard important après l'échéance (min)"],
  ["complaintEscalationHours", "Plainte sans résolution : relance après (h)"],
  ["transferAlertMinutes", "Remise entre livreurs non faite après (min)"],
];

function Settings() {
  const view = useView("view=settings");
  const [draft, setDraft] = useState<Json>({});
  const [saved, setSaved] = useState(false);
  if (!view.data) return <State error={view.error} loading />;
  const values = { ...view.data.settings, ...draft };
  return (
    <form
      className={`${card} space-y-2`}
      onSubmit={async (event) => {
        event.preventDefault();
        const payload = Object.fromEntries(SETTINGS.map(([key]) => [key, Number(values[key])]));
        setSaved(await view.send({ op: "settings", ...payload }));
      }}
    >
      {SETTINGS.map(([key, label]) => (
        <label key={key} className="block text-xs">
          {label}
          <input type="number" min={0} className={field} value={values[key]} onChange={(e) => { setSaved(false); setDraft({ ...draft, [key]: e.target.value }); }} />
        </label>
      ))}
      <State error={view.error} loading={false} />
      {saved ? <p role="status" className="text-xs">Réglages enregistrés.</p> : null}
      <button type="submit" className={primary} disabled={view.busy}>Enregistrer</button>
    </form>
  );
}

const TABS = [["dashboard", "Tableau de bord"], ["complaints", "Plaintes"], ["incidents", "Incidents"], ["journal", "Interventions"], ["settings", "Réglages"]] as const;

export function SupervisionPanel() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("dashboard");
  return (
    <div className="space-y-3">
      <Chips label="Supervision" options={TABS} value={tab} onChange={setTab} />
      {tab === "dashboard" ? <Dashboard /> : tab === "complaints" ? <Complaints /> : tab === "incidents" ? <Incidents /> : tab === "journal" ? <Journal /> : <Settings />}
    </div>
  );
}
