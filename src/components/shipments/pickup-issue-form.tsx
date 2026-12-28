"use client";

import { useState } from "react";
import { ShipButton } from "@/components/ship-button";
import { Textarea } from "@/components/ui/textarea";
import { ISSUE_TYPES, ISSUE_WISHES, type IssueType, type IssueWish } from "@/lib/shipments/rules";

const MIN_NOTE = 10;

function Choices<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
}: {
  name: string;
  label: string;
  options: Record<T, string>;
  value: T | null;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-xs font-bold text-muted-foreground">{label}</legend>
      {(Object.keys(options) as T[]).map((key) => (
        <label key={key} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold">
          <input
            type="radio"
            name={name}
            checked={value === key}
            onChange={() => onChange(key)}
            className="size-4 accent-primary"
          />
          {options[key]}
        </label>
      ))}
    </fieldset>
  );
}

/** Problème au point de retrait, avant que le client confirme la réception. */
export function PickupIssueForm({
  busy,
  onSend,
  onCancel,
}: {
  busy: boolean;
  onSend: (body: { action: "report_issue"; type: IssueType; wish: IssueWish; note: string }) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<IssueType | null>(null);
  const [wish, setWish] = useState<IssueWish | null>(null);
  const [note, setNote] = useState("");

  return (
    <form
      className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (type && wish) onSend({ action: "report_issue", type, wish, note });
      }}
    >
      <p className="text-sm">
        Le colis reste au point de retrait et la boutique n’est pas payée. Article non conforme : la boutique l’échange
        ou rembourse son prix, sans le transport.
      </p>
      <Choices name="issue-type" label="Que se passe-t-il ?" options={ISSUE_TYPES} value={type} onChange={setType} />
      <Choices name="issue-wish" label="Que souhaitez-vous ?" options={ISSUE_WISHES} value={wish} onChange={setWish} />
      <label className="block text-xs font-bold text-muted-foreground">
        Décrivez le problème
        <Textarea
          value={note}
          maxLength={300}
          onChange={(event) => setNote(event.target.value)}
          className="mt-1 min-h-20 rounded-xl bg-card"
        />
        <span className="font-normal">{MIN_NOTE} lettres au moins. La boutique et le partenaire le verront.</span>
      </label>
      <ShipButton
        type="submit"
        label="Envoyer le signalement"
        busy={busy}
        disabled={!type || !wish || note.trim().length < MIN_NOTE}
      />
      <ShipButton label="Retour" variant="ghost" disabled={busy} onClick={onCancel} />
    </form>
  );
}
