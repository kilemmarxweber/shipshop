"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { kgText, measuresError, parseKg, sanitizeCm, sanitizeKg, type ProductMeasures } from "@/lib/product-measures";

const SIDES = [
  ["lengthCm", "Longueur"],
  ["widthCm", "Largeur"],
  ["heightCm", "Hauteur"],
] as const;

/** Poids (kg) et dimensions (cm) d'un article. `onChange` ne donne que le champ modifié. */
export function ProductMeasuresFields({
  value,
  onChange,
}: {
  value: ProductMeasures;
  onChange: (changed: ProductMeasures) => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => ({
    weightGrams: value.weightGrams == null ? "" : kgText(value.weightGrams),
    lengthCm: String(value.lengthCm ?? ""),
    widthCm: String(value.widthCm ?? ""),
    heightCm: String(value.heightCm ?? ""),
  }));
  // Pas d'erreur « dimensions incomplètes » pendant qu'on les remplit.
  const [focused, setFocused] = useState(false);
  const error = focused ? null : measuresError(value);

  function edit(key: keyof typeof text, raw: string) {
    const clean = key === "weightGrams" ? sanitizeKg(raw) : sanitizeCm(raw);
    setText((prev) => ({ ...prev, [key]: clean }));
    onChange({ [key]: key === "weightGrams" ? parseKg(clean) : clean ? Number(clean) : null });
  }

  return (
    <fieldset
      className="min-w-0 space-y-3"
      aria-describedby={`${id}-hint`}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <legend className="text-sm font-semibold">
        Poids et dimensions <span className="font-normal text-muted-foreground">(facultatif)</span>
      </legend>
      <p id={`${id}-hint`} className="text-[12px] leading-snug text-muted-foreground">
        Pour un seul article, emballage compris. Sert à estimer le transport vers une autre ville.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-weight`}>Poids (kg)</Label>
        <Input
          id={`${id}-weight`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Ex. 1,5"
          value={text.weightGrams}
          onChange={(e) => edit("weightGrams", e.target.value)}
          className="bg-surface-2"
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {SIDES.map(([key, label]) => (
          <div key={key} className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-${key}`} className="text-xs">
              {label} (cm)
            </Label>
            <Input
              id={`${id}-${key}`}
              inputMode="numeric"
              autoComplete="off"
              value={text[key]}
              onChange={(e) => edit(key, e.target.value)}
              className="bg-surface-2"
            />
          </div>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
