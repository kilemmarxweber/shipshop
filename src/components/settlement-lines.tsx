import { ratePct, SETTLEMENT_LABEL, type Settlement } from "@/lib/settlement";
import { parseCurrency } from "@/lib/money";
import { formatMoney } from "@/lib/utils";

/** Détail privé du règlement d'une vente : boutique uniquement. */
export function SettlementLines({ settlement }: { settlement: Settlement }) {
  const money = (cents: number) => formatMoney(cents, parseCurrency(settlement.currency));
  const approx = settlement.estimated ? " (estimé)" : "";
  return (
    <dl className="rounded-xl border border-border bg-background/50 px-3 py-2 text-[11px] leading-5">
      <Row label="Brut" value={money(settlement.grossCents)} />
      <Row
        label={`Commission Kwetu Shop ${ratePct(settlement.feeBps)}`}
        value={`− ${money(settlement.commissionCents)}`}
      />
      {settlement.creatorCents > 0 ? (
        <Row label="Commission créateur" value={`− ${money(settlement.creatorCents)}`} />
      ) : null}
      <Row label={`Net vendeur${approx}`} value={money(settlement.netCents)} strong />
      <Row label="Règlement" value={SETTLEMENT_LABEL[settlement.status]} />
      {settlement.status === "adjusting" ? (
        <Row label="À rendre" value={money(settlement.returnCents)} />
      ) : null}
    </dl>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-bold text-trust" : "font-semibold text-foreground"}>{value}</dd>
    </div>
  );
}
