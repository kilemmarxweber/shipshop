"use client";

import { useI18n } from "@/components/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Date de naissance (AAAA-MM-JJ). Formulation neutre : on n'affiche ni âge
 * minimum ni date pré-remplie, pour ne pas souffler la « bonne » réponse.
 */
export function BirthDateField({
  id,
  value,
  onChange,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {t("auth.birthDate")}
        <span className="text-destructive"> *</span>
      </Label>
      <Input
        id={id}
        type="date"
        required
        autoComplete="bday"
        min="1900-01-01"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-hint`}
        className={cn("h-11", className)}
      />
      <p id={`${id}-hint`} className="text-[11px] text-muted-foreground">
        {t("auth.birthDateHint")}
      </p>
    </div>
  );
}
