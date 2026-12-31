"use client";

import { Check } from "lucide-react";
import { BUYER_NOTE_MAX, describeOptions, type StoredOptionGroup } from "@/lib/options/options";
import { Textarea } from "@/components/ui/textarea";
import { cn, formatMoney } from "@/lib/utils";

export type OptionGroupView = StoredOptionGroup;

/** Supplément par unité et ce qui manque encore (null : prêt à acheter). */
export function optionsState(groups: readonly OptionGroupView[] | undefined, ids: readonly string[]) {
  const { optionsCents, problem } = describeOptions(groups ?? [], ids);
  return { optionsCents, problem };
}

/** Prochain choix : un seul par groupe à choix unique, sinon ajout ou retrait. */
function toggle(ids: readonly string[], group: OptionGroupView, optionId: string): string[] {
  const inGroup = new Set(group.options.map((option) => option.id));
  const mine = ids.filter((id) => inGroup.has(id));
  const others = ids.filter((id) => !inGroup.has(id));
  if (mine.includes(optionId)) {
    // Choix unique obligatoire : on ne le décoche pas, on en choisit un autre.
    if (group.maxSelect === 1 && group.required) return [...ids];
    return [...others, ...mine.filter((id) => id !== optionId)];
  }
  if (group.maxSelect === 1) return [...others, optionId];
  if (mine.length >= group.maxSelect) return [...ids];
  return [...others, ...mine, optionId];
}

/**
 * Accompagnements et suppléments d'un article (restaurant…) et instructions
 * pour la boutique. Le prix de chaque option s'ajoute au prix affiché.
 */
export function ProductOptionsPicker({
  groups,
  value,
  onChange,
  note,
  onNoteChange,
  currency,
}: {
  groups: readonly OptionGroupView[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  note: string;
  onNoteChange: (note: string) => void;
  currency: string;
}) {
  if (!groups.length) return null;
  const chosen = new Set(value);
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
      {[...groups]
        .sort((a, b) => a.position - b.position)
        .map((group) => {
          const count = group.options.filter((option) => chosen.has(option.id)).length;
          const single = group.maxSelect === 1;
          const hint = group.required
            ? single
              ? "Obligatoire · 1 choix"
              : `Obligatoire · ${Math.max(1, group.minSelect)} à ${group.maxSelect} choix`
            : single
              ? "Facultatif · 1 choix"
              : `Facultatif · ${group.maxSelect} choix au plus`;
          return (
            <div key={group.id} role={single ? "radiogroup" : "group"} aria-label={group.name}>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold">{group.name}</p>
                <p
                  className={cn(
                    "shrink-0 text-[11px]",
                    group.required && count < Math.max(1, group.minSelect)
                      ? "font-semibold text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground",
                  )}
                >
                  {hint}
                </p>
              </div>
              <div className="space-y-1.5">
                {[...group.options]
                  .sort((a, b) => a.position - b.position)
                  .map((option) => {
                    const on = chosen.has(option.id);
                    const full = !single && !on && count >= group.maxSelect;
                    const disabled = !option.isAvailable || full;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role={single ? "radio" : "checkbox"}
                        aria-checked={on}
                        disabled={disabled}
                        onClick={() => onChange(toggle(value, group, option.id))}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                          on ? "border-primary bg-primary/10" : "border-border bg-surface-2",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center border",
                            single ? "rounded-full" : "rounded-md",
                            on ? "border-primary bg-primary text-white" : "border-field-border",
                          )}
                        >
                          {on ? <Check className="size-3.5" strokeWidth={3} /> : null}
                        </span>
                        <span className={cn("min-w-0 flex-1 break-words", !option.isAvailable && "line-through")}>
                          {option.name}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {!option.isAvailable
                            ? "Épuisé"
                            : option.priceCents > 0
                              ? `+ ${formatMoney(option.priceCents, currency)}`
                              : "Inclus"}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          );
        })}
      <div>
        <label htmlFor="buyer-note" className="mb-1.5 block text-sm font-semibold">
          Instructions pour la boutique <span className="font-normal text-muted-foreground">(facultatif)</span>
        </label>
        <Textarea
          id="buyer-note"
          value={note}
          maxLength={BUYER_NOTE_MAX}
          onChange={(event) => onNoteChange(event.target.value)}
          placeholder="Ex. : sans oignons, bien cuit"
          rows={2}
        />
      </div>
    </section>
  );
}
