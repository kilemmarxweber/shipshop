"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { usePageBack } from "@/components/back-nav-context";
import { PageLoader } from "@/components/page-loader";
import { WantedForm, type WantedEdit } from "@/components/wanted-form";
import { fetchJson } from "@/lib/fetch-json";

type Loaded = { request: WantedEdit & { canEdit?: boolean } } | { error: string };

/** Corriger sa demande : le même formulaire, rempli. Le serveur décide du droit. */
export default function EditWantedPage() {
  const { id } = useParams<{ id: string }>();
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let stop = false;
    void fetchJson<{ request?: WantedEdit & { canEdit?: boolean }; error?: string }>(
      `/api/wanted/${id}`,
    ).then(({ data }) => {
      if (stop) return;
      setLoaded(
        data?.request ? { request: data.request } : { error: data?.error ?? "Demande introuvable" },
      );
    });
    return () => {
      stop = true;
    };
  }, [id]);

  if (!loaded) return <PageLoader />;
  if ("request" in loaded && loaded.request.canEdit) {
    return <WantedForm edit={loaded.request} />;
  }
  return (
    <Refused
      id={id}
      text={
        "error" in loaded
          ? loaded.error
          : "Cette demande ne peut plus être modifiée. Dès qu’un vendeur a répondu, tu peux seulement la clôturer."
      }
    />
  );
}

function Refused({ id, text }: { id: string; text: string }) {
  usePageBack({ fallbackHref: `/wanted/${id}` });
  return <p className="px-5 py-16 text-center text-sm text-muted-foreground">{text}</p>;
}
