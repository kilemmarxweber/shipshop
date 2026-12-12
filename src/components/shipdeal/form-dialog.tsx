"use client";

/**
 * Petit formulaire modal décrit par une spécification (titre, champs,
 * envoi). Sert aux actions vendeur des précommandes : motif, quantités,
 * date estimée…
 */
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import { useState } from "react";

export type FormField = {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "textarea" | "select";
  required?: boolean;
  min?: number;
  max?: number;
  /** Longueur minimale d'un texte obligatoire (motif…) */
  minLength?: number;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  initial?: string;
};

export type FormSpec = {
  key: number;
  title: string;
  description?: string;
  fields: FormField[];
  submitLabel: string;
  danger?: boolean;
  /** Renvoie true si l'action a réussi (ferme la fenêtre). */
  onSubmit: (values: Record<string, string>) => Promise<boolean>;
};

let formSeq = 0;
/** Clé unique d'une spécification (à appeler dans un gestionnaire d'événement). */
export function nextFormKey() {
  formSeq += 1;
  return formSeq;
}

export function FormDialog({
  spec,
  onClose,
}: {
  spec: FormSpec | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={spec != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        {spec ? <FormBody key={spec.key} spec={spec} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function FormBody({ spec, onClose }: { spec: FormSpec; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(spec.fields.map((field) => [field.name, field.initial ?? ""])),
  );
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  function validate() {
    for (const field of spec.fields) {
      const value = (values[field.name] ?? "").trim();
      if (!value) {
        if (field.required) return `${field.label} : champ obligatoire`;
        continue;
      }
      if (field.type === "number") {
        const n = Number(value);
        if (!Number.isInteger(n)) return `${field.label} : nombre entier attendu`;
        if (field.min !== undefined && n < field.min) {
          return `${field.label} : minimum ${field.min}`;
        }
        if (field.max !== undefined && n > field.max) {
          return `${field.label} : maximum ${field.max}`;
        }
      }
      if (field.minLength && value.length < field.minLength) {
        return `${field.label} : ${field.minLength} caractères minimum`;
      }
    }
    return null;
  }

  async function submit() {
    const problem = validate();
    setError(problem);
    if (problem) return;
    setSending(true);
    const ok = await spec.onSubmit(values);
    setSending(false);
    if (ok) onClose();
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{spec.title}</DialogTitle>
        {spec.description ? (
          <DialogDescription>{spec.description}</DialogDescription>
        ) : null}
      </DialogHeader>

      {spec.fields.map((field) => {
        const id = `form-${spec.key}-${field.name}`;
        const value = values[field.name] ?? "";
        const set = (next: string) =>
          setValues((prev) => ({ ...prev, [field.name]: next }));
        return (
          <div key={field.name} className="grid gap-1.5">
            <Label htmlFor={id}>
              {field.label}
              {field.required ? <span className="text-red-600"> *</span> : null}
            </Label>
            {field.type === "textarea" ? (
              <Textarea
                id={id}
                value={value}
                maxLength={field.max ?? 500}
                placeholder={field.placeholder}
                onChange={(event) => set(event.target.value)}
              />
            ) : field.type === "select" ? (
              <select
                id={id}
                value={value}
                onChange={(event) => set(event.target.value)}
                className="h-9 rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:text-sm"
              >
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id={id}
                type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                inputMode={field.type === "number" ? "numeric" : undefined}
                min={field.type === "number" ? field.min : undefined}
                max={field.type === "number" ? field.max : undefined}
                step={field.type === "number" ? 1 : undefined}
                value={value}
                placeholder={field.placeholder}
                onChange={(event) => set(event.target.value)}
              />
            )}
            {field.hint ? <p className="text-xs text-muted-foreground">{field.hint}</p> : null}
          </div>
        );
      })}

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <Button
        type="submit"
        disabled={sending}
        className={cn(
          "h-11 w-full font-semibold",
          spec.danger
            ? "bg-red-600 text-white hover:bg-red-700"
            : "bg-[#00C853] text-black hover:bg-[#00b34a]",
        )}
      >
        {sending ? <Loader2 className="size-4 animate-spin" /> : spec.submitLabel}
      </Button>
    </form>
  );
}
