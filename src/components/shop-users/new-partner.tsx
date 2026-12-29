"use client";

import { PartnerForm } from "@/components/shop-users/forms";
import { usePeopleAction } from "@/components/shop-users/use-people-action";
import { Button } from "@/components/ui/button";
import { partnersApi } from "@/lib/shop-users-client";
import { Building2 } from "lucide-react";
import { useState } from "react";

/** « Nouveau partenaire » : bouton et formulaire de l'équipe Kwetu Shop. */
export function NewPartner({ onCreated }: { onCreated: (id: string) => void }) {
  const { busy, act } = usePeopleAction();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full gap-2 rounded-xl text-sm font-extrabold"
        onClick={() => setOpen(true)}
      >
        <Building2 aria-hidden />
        Nouveau partenaire
      </Button>
      {open ? (
        <PartnerForm
          legal
          busy={busy}
          onClose={() => setOpen(false)}
          onSubmit={(input) =>
            void act(async () => {
              const { partner } = await partnersApi.create(input);
              setOpen(false);
              onCreated(partner.id);
              return "Partenaire créé";
            })
          }
        />
      ) : null}
    </>
  );
}
