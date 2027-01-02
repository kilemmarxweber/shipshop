"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchJson } from "@/lib/fetch-json";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type Prices = {
  passes?: { dayCents: number; monthCents: number; replayCents?: number };
  organizerBps?: number;
  error?: string;
};

/** Prix des forfaits et des rediffusions, en dollars. 0 : non proposé. */
export function LivePassPrices() {
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [share, setShare] = useState("");
  const [replay, setReplay] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  function fill(prices: NonNullable<Prices["passes"]>, bps: number) {
    setDay(String(prices.dayCents / 100));
    setMonth(String(prices.monthCents / 100));
    setShare(String(bps / 100));
    setReplay(String((prices.replayCents ?? 0) / 100));
    setReady(true);
  }

  useEffect(() => {
    void fetchJson<Prices>("/api/admin/live-passes")
      .then(({ res, data }) => {
        if (res.ok && data?.passes) fill(data.passes, data.organizerBps ?? 6000);
      })
      .catch(() => {});
  }, []);

  async function save() {
    const cents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);
    const body = {
      dayCents: cents(day),
      monthCents: cents(month),
      replayCents: cents(replay),
      organizerBps: cents(share),
    };
    if (!Object.values(body).every((value) => Number.isInteger(value) && value >= 0) || body.organizerBps > 10_000) {
      toast.error("Prix ou part invalide");
      return;
    }
    setBusy(true);
    const { res, data } = await fetchJson<Prices>("/api/admin/live-passes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!res.ok || !data?.passes) {
      toast.error(data?.error ?? "Enregistrement impossible");
      return;
    }
    fill(data.passes, data.organizerBps ?? body.organizerBps);
    toast.success("Forfaits enregistrés");
  }

  if (!ready) return null;
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">Forfaits des directs (en $ US)</p>
      <p className="text-xs text-muted-foreground">
        Après 5 minutes gratuites : billet de l’événement ou forfait. 0 = forfait non proposé. La part des artistes
        est versée à la fin du forfait, le reste revient à Kuetu Shop. Organisateur sans compte : Kuetu Shop garde
        aussi sa part, à lui reverser. « Événement passé » : prix pour revoir sans billet ni forfait, même partage.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-xs">
          Jour
          <Input inputMode="decimal" value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 w-28" />
        </label>
        <label className="text-xs">
          Mois
          <Input inputMode="decimal" value={month} onChange={(e) => setMonth(e.target.value)} className="mt-1 w-28" />
        </label>
        <label className="text-xs">
          Événement passé
          <Input inputMode="decimal" value={replay} onChange={(e) => setReplay(e.target.value)} className="mt-1 w-28" />
        </label>
        <label className="text-xs">
          Part des artistes (%)
          <Input inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} className="mt-1 w-28" />
        </label>
        <Button type="button" disabled={busy} onClick={() => void save()}>
          Enregistrer
        </Button>
      </div>
    </div>
  );
}
