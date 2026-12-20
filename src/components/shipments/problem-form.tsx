"use client";

import { useState } from "react";
import { Field } from "@/components/admin-transport/shared";
import { ShipButton } from "@/components/ship-button";
import { Textarea } from "@/components/ui/textarea";

/** Retard ou problème : le message part au client, et à l'autre professionnel du colis. */
export function ProblemForm({
  late,
  busy,
  onSubmit,
  onBack,
}: {
  late: boolean;
  busy: boolean;
  onSubmit: (body: object, done: string) => void;
  onBack: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ action: "problem", late, note }, "Le client est prévenu");
      }}
    >
      <Field label={late ? "Raison du retard et nouvelle date" : "Que se passe-t-il ?"}>
        <Textarea
          value={note}
          maxLength={300}
          required
          onChange={(event) => setNote(event.target.value)}
          className="min-h-20 rounded-xl"
        />
      </Field>
      <p className="text-xs text-muted-foreground">Le client reçoit ce message.</p>
      <ShipButton type="submit" label="Prévenir le client" busy={busy} disabled={note.trim().length < 5} />
      <ShipButton label="Retour" variant="ghost" disabled={busy} onClick={onBack} />
    </form>
  );
}
