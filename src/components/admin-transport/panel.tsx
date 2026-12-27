"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { Pager } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { askConfirm } from "@/lib/confirm";
import { fetchJson } from "@/lib/fetch-json";
import { kmBetween } from "@/lib/geo/match";
import { APP_CURRENCIES } from "@/lib/money";
import { delayText, KIND_LABEL, MODE_LABEL } from "@/lib/transport/rules";
import { cn, formatMoney } from "@/lib/utils";
import { ProviderDialog, RateDialog, RouteDialog } from "./dialogs";
import { PartnerDialog, PartnerState } from "./partner-dialog";
import {
  amountText,
  controlClass,
  parseAmount,
  sanitizeAmount,
  saveTransport,
  type DestinationPartner,
  type ModeDefault,
  type Provider,
  type Rate,
  type Route,
  type Save,
  type TransportData,
} from "./shared";
import { TransportSimulator } from "./simulator";

type Open =
  | { what: "route" }
  | { what: "rate"; route: Route; rate: Rate | null }
  | { what: "provider"; provider: Provider | null }
  | { what: "partner"; partner: DestinationPartner | null };

type Apply = (...args: Parameters<Save>) => Promise<void>;

const linkClass = "min-h-9 px-1 text-xs font-semibold text-primary disabled:opacity-50";
/** Pourquoi ce tarif ne s'applique pas aujourd'hui, ou null s'il s'applique. */
function rateState(rate: Rate) {
  const today = new Date().toLocaleDateString("en-CA");
  if (!rate.isActive) return "désactivé";
  if (rate.validTo && rate.validTo < today) return "expiré";
  return rate.validFrom && rate.validFrom > today ? "pas encore valable" : null;
}
const frenchDay = (day: string) => day.split("-").reverse().join("/");

/** Routes entre villes, transporteurs et tarifs au kilo. */
export function AdminTransportPanel() {
  const [data, setData] = useState<TransportData | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  /** Recherche envoyée au serveur, après une courte pause de frappe. */
  const [query, setQuery] = useState("");
  const [routesPage, setRoutesPage] = useState(1);
  const [partnersPage, setPartnersPage] = useState(1);
  const [providersPage, setProvidersPage] = useState(1);
  /** Seule la dernière demande compte : une page en retard n'écrase pas la suivante. */
  const latest = useRef(0);

  const load = useCallback(() => {
    const params = new URLSearchParams({
      routesPage: String(routesPage),
      partnersPage: String(partnersPage),
      q: query,
    });
    const asked = ++latest.current;
    return fetchJson<TransportData>(`/api/admin/transport?${params}`).then(({ res, data: next }) => {
      if (asked !== latest.current) return;
      const ok = res.ok && Boolean(next?.routes);
      setFailed(!ok);
      if (ok) setData(next);
    });
  }, [routesPage, partnersPage, query]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setRoutesPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const save: Save = async (method, body, done) => {
    setBusy(true);
    const refused = await saveTransport(method, body);
    if (!refused) {
      toast.success(done);
      await load();
    }
    setBusy(false);
    return refused;
  };
  /** Bouton direct, sans fenêtre : la raison d'un refus s'affiche en notification. */
  const apply: Apply = async (...args) => {
    const refused = await save(...args);
    if (refused) toast.error(refused);
  };

  if (!data) {
    return failed ? (
      <div className="space-y-3 py-6 text-center">
        <p className="text-sm text-muted-foreground">Les routes n’ont pas pu être chargées.</p>
        <Button type="button" variant="outline" onClick={() => void load()}>
          Réessayer
        </Button>
      </div>
    ) : (
      <p className="py-6 text-center text-sm text-muted-foreground">Chargement…</p>
    );
  }

  const close = () => setOpen(null);
  const routes = data.routes;
  const pagesOf = (total: number) => Math.max(1, Math.ceil(total / data.pageSize));
  const providerPage = Math.min(providersPage, pagesOf(data.providers.length));
  const providers = data.providers.slice((providerPage - 1) * data.pageSize, providerPage * data.pageSize);

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <Title text="Routes">
          <Button type="button" className="h-10 gap-1.5" onClick={() => setOpen({ what: "route" })}>
            <Plus className="size-4" /> Nouvelle route
          </Button>
        </Title>
        {data.routesCount > 6 ? (
          <input
            type="search"
            className={controlClass}
            placeholder="Chercher une ville"
            aria-label="Chercher une route"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        ) : null}
        {routes.length === 0 ? (
          <p className="rounded-xl border border-border px-3 py-4 text-sm text-muted-foreground">
            {data.routesCount === 0
              ? "Aucune route : pour l’instant, les colis ne partent pas vers une autre ville."
              : "Aucune route pour cette ville."}
          </p>
        ) : null}
        <ul className="grid items-start gap-3 lg:grid-cols-2">
          {routes.map((route) => (
            <RouteCard
              key={route.id}
              route={route}
              providers={data.providers}
              busy={busy}
              apply={apply}
              onRate={(rate) => setOpen({ what: "rate", route, rate })}
            />
          ))}
        </ul>
        <Pager page={data.routesPage} pages={pagesOf(data.routesTotal)} busy={busy} onPage={setRoutesPage} />
      </section>

      <section className="space-y-3">
        <Title text="Essayer un envoi" />
        <TransportSimulator />
      </section>

      <section className="space-y-3">
        <Title text="Transporteurs">
          <Button
            type="button"
            variant="outline"
            className="h-10 gap-1.5"
            onClick={() => setOpen({ what: "provider", provider: null })}
          >
            <Plus className="size-4" /> Ajouter
          </Button>
        </Title>
        {data.providers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun transporteur enregistré.</p>
        ) : null}
        <ul className="grid gap-2 sm:grid-cols-2">
          {providers.map((p) => (
            <li key={p.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-3">
              <div className={cn("min-w-0 flex-1", !p.isActive && "opacity-60")}>
                <p className="truncate text-sm font-semibold">{p.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {[p.modes.map((m) => MODE_LABEL[m]).join(", "), p.phone, p.isActive ? null : "désactivé"]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <button type="button" className={linkClass} onClick={() => setOpen({ what: "provider", provider: p })}>
                Modifier
              </button>
              <Toggle
                active={p.isActive}
                busy={busy}
                onClick={async () => {
                  if (p.isActive && !(await confirmOff(`Désactiver le transporteur ${p.name} ?`))) return;
                  void apply(
                    "PATCH",
                    { type: "provider", id: p.id, isActive: !p.isActive },
                    p.isActive ? "Transporteur désactivé" : "Transporteur activé",
                  );
                }}
              />
            </li>
          ))}
        </ul>
        <Pager page={providerPage} pages={pagesOf(data.providers.length)} onPage={setProvidersPage} />
      </section>

      <section className="space-y-3">
        <Title text="Partenaires à l’arrivée">
          <Button
            type="button"
            variant="outline"
            className="h-10 gap-1.5"
            onClick={() => setOpen({ what: "partner", partner: null })}
          >
            <Plus className="size-4" /> Ajouter
          </Button>
        </Title>
        <p className="text-sm text-muted-foreground">
          Le partenaire reçoit le colis dans la ville d’arrivée, puis le remet au client ou le fait livrer. Sans
          partenaire, le client retire son colis auprès du transporteur.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.partners.map((p) => (
            <li key={p.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-3">
              <div className={cn("min-w-0 flex-1", !(p.isActive && p.companyActive) && "opacity-60")}>
                <p className="text-sm font-semibold break-words">
                  {p.city.name} · {p.name}
                </p>
                <p className="text-[11px] break-words text-muted-foreground">{p.address}</p>
                <PartnerState partner={p} />
              </div>
              <button type="button" className={linkClass} onClick={() => setOpen({ what: "partner", partner: p })}>
                Modifier
              </button>
              <Toggle
                active={p.isActive}
                busy={busy}
                onClick={async () => {
                  if (p.isActive && !(await confirmOff(`Désactiver le partenaire ${p.name} à ${p.city.name} ?`))) return;
                  void apply(
                    "PATCH",
                    { type: "partner", id: p.id, isActive: !p.isActive },
                    p.isActive ? "Plus de nouveau colis pour ce partenaire" : "Partenaire activé",
                  );
                }}
              />
            </li>
          ))}
        </ul>
        <Pager page={data.partnersPage} pages={pagesOf(data.partnersTotal)} busy={busy} onPage={setPartnersPage} />
      </section>

      <section className="space-y-3">
        <Title text="Tarif général" />
        <p className="text-sm text-muted-foreground">
          Prix proposé quand vous ajoutez un moyen sur une route. Le changer ne modifie pas les routes existantes.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {data.defaults.map((value) => (
            <DefaultPrice
              key={`${value.mode}-${value.pricePerKgCents}-${value.currency}`}
              value={value}
              busy={busy}
              apply={apply}
            />
          ))}
        </div>
      </section>

      {open?.what === "route" ? <RouteDialog defaults={data.defaults} onClose={close} save={save} /> : null}
      {open?.what === "rate" ? (
        <RateDialog
          route={open.route}
          rate={open.rate}
          providers={data.providers}
          defaults={data.defaults}
          onClose={close}
          save={save}
        />
      ) : null}
      {open?.what === "provider" ? <ProviderDialog provider={open.provider} onClose={close} save={save} /> : null}
      {open?.what === "partner" ? (
        <PartnerDialog partner={open.partner} companies={data.companies} onClose={close} save={save} />
      ) : null}
    </div>
  );
}

const confirmOff = (title: string) =>
  askConfirm({ title, description: "Plus proposé aux nouveaux colis. Vous pourrez le réactiver.", confirmLabel: "Désactiver" });

function Title({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3">
      <h2 className="text-base font-bold">{text}</h2>
      {children}
    </div>
  );
}

function Toggle({ active, busy, onClick }: { active: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn(linkClass, active && "text-muted-foreground")}
      disabled={busy}
      onClick={onClick}
    >
      {active ? "Désactiver" : "Activer"}
    </button>
  );
}

function RouteCard({
  route,
  providers,
  busy,
  apply,
  onRate,
}: {
  route: Route;
  providers: Provider[];
  busy: boolean;
  apply: Apply;
  onRate: (rate: Rate | null) => void;
}) {
  const { fromCity, toCity, kind } = route;
  const closed = [fromCity, toCity].find((city) => !city.isActive);
  const otherKind = kind === "REGIONAL" ? "INTERCITY" : "REGIONAL";
  return (
    <li className="min-w-0 rounded-xl border border-border p-3">
      <div className={cn(!route.isActive && "opacity-60")}>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm font-semibold">
          {fromCity.name} <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-label="vers" />{" "}
          {toCity.name}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {[
            KIND_LABEL[kind],
            `${Math.round(kmBetween(fromCity, toCity)).toLocaleString("fr")} km`,
            route.isActive ? null : "désactivée",
            closed ? `${closed.name} est désactivée` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {route.rates.length === 0 ? (
        <p className="py-3 text-xs text-muted-foreground">Aucun moyen : cette route n’est pas proposée.</p>
      ) : (
        <ul className="my-2 divide-y divide-border border-y border-border">
          {route.rates.map((rate) => (
            <li key={rate.id} className="flex flex-wrap items-center gap-x-2 py-2">
              <div className={cn("min-w-40 flex-1", (!route.isActive || rateState(rate)) && "opacity-60")}>
                <p className="text-sm">
                  <span className="font-medium">{MODE_LABEL[rate.mode]}</span>{" "}
                  <span className="tabular-nums">
                    {rate.pricePerKgCents == null
                      ? "sur devis"
                      : `${formatMoney(rate.pricePerKgCents, rate.currency)}/kg`}
                  </span>
                </p>
                <RateDetails rate={rate} provider={providers.find((p) => p.id === rate.providerId)} />
              </div>
              <button type="button" className={linkClass} onClick={() => onRate(rate)}>
                Modifier
              </button>
              <Toggle
                active={rate.isActive}
                busy={busy}
                onClick={async () => {
                  const name = `${MODE_LABEL[rate.mode]}, ${fromCity.name} vers ${toCity.name}`;
                  if (rate.isActive && !(await confirmOff(`Désactiver le tarif ${name} ?`))) return;
                  void apply(
                    "PATCH",
                    { type: "rate", id: rate.id, rate: { isActive: !rate.isActive } },
                    rate.isActive ? "Tarif désactivé" : "Tarif activé",
                  );
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3">
        <button type="button" className={linkClass} onClick={() => onRate(null)}>
          Ajouter un moyen
        </button>
        {kind === "INTERNATIONAL" ? null : (
          <button
            type="button"
            className={cn(linkClass, "text-muted-foreground")}
            disabled={busy}
            onClick={() =>
              void apply(
                "PATCH",
                { type: "route", id: route.id, kind: otherKind },
                `Route ${KIND_LABEL[otherKind].toLowerCase()}`,
              )
            }
          >
            Passer en {KIND_LABEL[otherKind].toLowerCase()}
          </button>
        )}
        <Toggle
          active={route.isActive}
          busy={busy}
          onClick={async () => {
            if (route.isActive && !(await confirmOff(`Désactiver la route ${fromCity.name} vers ${toCity.name} ?`))) return;
            void apply(
              "PATCH",
              { type: "route", id: route.id, isActive: !route.isActive },
              route.isActive ? "Route désactivée" : "Route activée",
            );
          }}
        />
      </div>
    </li>
  );
}

function RateDetails({ rate, provider }: { rate: Rate; provider?: Provider }) {
  const { validFrom, validTo } = rate;
  const period =
    validFrom && validTo
      ? `du ${frenchDay(validFrom)} au ${frenchDay(validTo)}`
      : validFrom
        ? `à partir du ${frenchDay(validFrom)}`
        : validTo
          ? `jusqu’au ${frenchDay(validTo)}`
          : null;
  const details = [
    provider ? `${provider.name}${provider.isActive ? "" : " (désactivé)"}` : null,
    rate.minCents ? `minimum ${formatMoney(rate.minCents, rate.currency)}` : null,
    delayText(rate.minDays, rate.maxDays),
    rate.volumetricDivisor ? `volume ÷ ${rate.volumetricDivisor}` : null,
    rate.customsCents != null ? `douane ${formatMoney(rate.customsCents, rate.currency)}` : null,
    period,
    rateState(rate),
  ].filter(Boolean);
  return details.length ? <p className="text-[11px] text-muted-foreground">{details.join(" · ")}</p> : null;
}

function DefaultPrice({ value, busy, apply }: { value: ModeDefault; busy: boolean; apply: Apply }) {
  const [price, setPrice] = useState(amountText(value.pricePerKgCents));
  const [currency, setCurrency] = useState(value.currency);
  const changed = parseAmount(price) !== value.pricePerKgCents || currency !== value.currency;
  const label = MODE_LABEL[value.mode];
  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        void apply(
          "PATCH",
          { type: "default", mode: value.mode, pricePerKgCents: parseAmount(price), currency },
          "Tarif général modifié",
        );
      }}
    >
      <p className="text-xs font-semibold">{label}, par kilo</p>
      <div className="flex gap-2">
        <input
          className={controlClass}
          inputMode="decimal"
          placeholder="Aucun"
          aria-label={`${label}, prix par kilo`}
          value={price}
          onChange={(e) => setPrice(sanitizeAmount(e.target.value))}
        />
        <select
          className={cn(controlClass, "w-20 shrink-0")}
          aria-label={`${label}, devise`}
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          {APP_CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      {changed ? (
        <Button type="submit" variant="outline" className="h-10 w-full" disabled={busy}>
          Enregistrer
        </Button>
      ) : null}
    </form>
  );
}
