"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CATEGORIES } from "@/lib/categories";
import { fetchJson } from "@/lib/fetch-json";

/** « Sans type » dans la liste d'origine (même valeur que le serveur). */
const NO_TYPE = "none";
/** Limite du serveur pour des Business cochés un par un. */
const MAX_PICKED = 200;

type Type = {
  id: string;
  sector: string;
  label: string;
  isActive: boolean;
  requiresVerification: boolean;
  shopCount: number;
};

type Row = {
  id: string;
  name: string;
  slug: string;
  ownerName: string | null;
  city: string | null;
  productCount: number;
  categories: string[];
};

type Page = { shops: Row[]; total: number; nextCursor: string | null };

const categoryName = (id: string) => CATEGORIES.find((item) => item.id === id)?.label ?? id;

async function readShops(from: string, q: string, cursor: string | null): Promise<Page | null> {
  const search = new URLSearchParams({ from, q });
  if (cursor) search.set("cursor", cursor);
  try {
    const { res, data } = await fetchJson<Page>(`/api/admin/business-type-shops?${search}`);
    return res.ok && data ? data : null;
  } catch {
    return null;
  }
}

const SELECT = "h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm";

/**
 * Donner un type aux Business créés avant les types (ou le changer), pour que
 * l'interrupteur du type agisse aussi sur eux.
 */
export function AssignTypePanel({
  types,
  sectors,
  confirm,
  onChanged,
}: {
  types: Type[];
  sectors: { id: string; label: string }[];
  confirm: (options: { title: string; description: string; confirmLabel: string }) => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  const [from, setFrom] = useState(NO_TYPE);
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [list, setList] = useState<(Page & { key: string; failed?: boolean }) | null>(null);
  const [version, setVersion] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const key = `${from}|${q}|${version}`;

  useEffect(() => {
    const timer = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    let alive = true;
    void readShops(from, q, null).then((page) => {
      if (!alive) return;
      const empty = { shops: [], total: 0, nextCursor: null, failed: true };
      setList({ key: `${from}|${q}|${version}`, ...(page ?? empty) });
    });
    return () => {
      alive = false;
    };
  }, [from, q, version]);

  // Tant que la nouvelle liste n'est pas là, rien ne s'applique à l'ancienne.
  const loading = list?.key !== key || input.trim() !== q;
  const rows = list?.shops ?? [];
  const total = list?.total ?? 0;
  const count = all ? total : picked.length;
  // Un type vérifié demande un dossier : il ne s'attribue pas d'ici.
  const targets = types.filter((type) => type.id !== from && !type.requiresVerification);
  const chosen = targets.find((type) => type.id === target);

  const clear = () => {
    setAll(false);
    setPicked([]);
  };

  function check(id: string) {
    // Décocher après « Tout sélectionner » : on repart des Business affichés.
    const current = all ? rows.map((row) => row.id).slice(0, MAX_PICKED) : picked;
    setAll(false);
    if (current.includes(id)) return setPicked(current.filter((item) => item !== id));
    if (current.length >= MAX_PICKED) {
      return void toast.error(`${MAX_PICKED} au maximum : utilisez « Tout sélectionner »`);
    }
    setPicked([...current, id]);
  }

  async function more() {
    if (!list?.nextCursor) return;
    const page = await readShops(from, q, list.nextCursor);
    if (!page) return void toast.error("Liste indisponible");
    setList((current) =>
      current && current.key === key
        ? { ...current, shops: [...current.shops, ...page.shops], nextCursor: page.nextCursor }
        : current,
    );
  }

  async function apply(type: Type | null) {
    if (!count) return;
    const sure = await confirm(
      type
        ? {
            title: `Attribuer « ${type.label} » à ${count} Business ?`,
            description: type.isActive
              ? "L’interrupteur de ce type agira désormais sur eux."
              : "Ce type est désactivé : ces Business et leurs articles seront masqués pour les acheteurs.",
            confirmLabel: "Attribuer",
          }
        : {
            title: `Retirer le type de ${count} Business ?`,
            description: "Ils redeviennent sans type et restent visibles : aucun interrupteur ne les masque.",
            confirmLabel: "Retirer le type",
          },
    );
    if (!sure) return;
    setBusy(true);
    try {
      const { res, data } = await fetchJson<{ updated?: number; error?: string }>("/api/admin/business-type-shops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ typeId: type?.id ?? null, from, ...(all ? { q, expected: total } : { shopIds: picked }) }),
      });
      if (!res.ok) toast.error(data?.error ?? "Attribution impossible");
      else toast.success(`${data?.updated ?? 0} Business mis à jour`);
      // Aussi après un refus : la liste affichée n'est peut-être plus la bonne.
      clear();
      setTarget("");
      setVersion((value) => value + 1);
      await onChanged();
    } catch {
      toast.error("Attribution impossible. Vérifiez votre réseau.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 space-y-3 rounded-2xl border border-border p-3">
      <p className="text-xs text-muted-foreground">
        Les vitrines d’occasion et les Business à dossier (pharmacie…) ne sont pas listés.
      </p>
      <select
        aria-label="Business à afficher"
        className={SELECT}
        value={from}
        onChange={(event) => {
          setFrom(event.target.value);
          setTarget("");
          clear();
        }}
      >
        <option value={NO_TYPE}>Sans type</option>
        {types
          .filter((type) => type.shopCount > 0 && !type.requiresVerification)
          .map((type) => (
            <option key={type.id} value={type.id}>
              {type.label}
            </option>
          ))}
      </select>
      <Input
        type="search"
        aria-label="Rechercher un Business"
        placeholder="Nom, propriétaire ou catégorie…"
        maxLength={80}
        value={input}
        onChange={(event) => {
          setInput(event.target.value);
          clear();
        }}
      />

      {loading ? <p className="text-xs text-muted-foreground">Chargement…</p> : null}
      {!loading && list.failed ? <p className="text-xs text-muted-foreground">Liste indisponible.</p> : null}
      {!loading && !list.failed && !total ? <p className="text-xs text-muted-foreground">Aucun Business.</p> : null}

      {!loading && total ? (
        <>
          <label className="flex items-center gap-3 px-3 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={all}
              onChange={() => {
                setAll(!all);
                setPicked([]);
              }}
            />
            Tout sélectionner ({total})
          </label>
          <ul className="max-h-96 space-y-2 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  aria-label={row.name}
                  checked={all || picked.includes(row.id)}
                  onChange={() => check(row.id)}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{row.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {[row.ownerName, row.city, `${row.productCount} article(s)`].filter(Boolean).join(" · ")}
                  </p>
                  {row.categories.length ? (
                    <p className="text-[11px] text-muted-foreground">
                      Vend : {row.categories.map(categoryName).join(", ")}
                    </p>
                  ) : null}
                </div>
                <Link href={`/shop/${row.slug}`} target="_blank" className="shrink-0 text-xs text-primary">
                  Voir
                </Link>
              </li>
            ))}
          </ul>
          {list.nextCursor ? (
            <Button variant="outline" className="w-full" onClick={() => void more()}>
              Voir plus ({total - rows.length})
            </Button>
          ) : null}
        </>
      ) : null}

      <select
        aria-label="Type à attribuer"
        className={SELECT}
        value={chosen ? target : ""}
        onChange={(event) => setTarget(event.target.value)}
      >
        <option value="">Type à attribuer…</option>
        {sectors.map((sector) => {
          const options = targets.filter((type) => type.sector === sector.id);
          if (!options.length) return null;
          return (
            <optgroup key={sector.id} label={sector.label}>
              {options.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                  {type.isActive ? "" : " (désactivé)"}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <Button
        className="w-full"
        disabled={busy || loading || !count || !chosen}
        onClick={() => void apply(chosen ?? null)}
      >
        Attribuer à {count} Business
      </Button>
      {from !== NO_TYPE ? (
        <Button variant="outline" className="w-full" disabled={busy || loading || !count} onClick={() => void apply(null)}>
          Retirer le type
        </Button>
      ) : null}
    </section>
  );
}
