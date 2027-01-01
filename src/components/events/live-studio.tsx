"use client";

import { Button } from "@/components/ui/button";
import { askConfirm } from "@/lib/confirm";
import { eventDay, eventTime } from "@/lib/events/when";
import { fetchJson } from "@/lib/fetch-json";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Studio = {
  configured: boolean;
  enabled: boolean;
  ended: boolean;
  camera: { url: string; key: string } | null;
  cameraOn: boolean;
  viewers: number;
  hasReplay: boolean;
  error?: string;
};

const CHUNK = 8 * 1024 * 1024;

/** Envoi par morceaux : le serveur dit où reprendre si l'un d'eux s'est perdu. */
async function sendReplay(eventId: string, file: File, onProgress: (ratio: number) => void) {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    let res: Response;
    try {
      res = await fetch(`/api/events/${eventId}/replay?offset=${offset}&total=${file.size}&ext=${extension}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, offset + CHUNK),
      });
    } catch {
      if (++failures > 3) throw new Error("Connexion perdue pendant l’envoi");
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      continue;
    }
    const data = (await res.json().catch(() => ({}))) as { received?: number; error?: string };
    if (res.status === 409 && typeof data.received === "number" && ++failures <= 3) {
      offset = data.received;
      continue;
    }
    if (!res.ok || typeof data.received !== "number") throw new Error(data.error ?? "Envoi impossible");
    offset = data.received;
    failures = 0;
    onProgress(offset / file.size);
  }
}

function Field({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  return (
    <div className="mt-2">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-1 flex gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-muted px-2 py-2 text-xs">
          {shown ? value : "••••••••••••"}
        </code>
        {secret ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setShown((v) => !v)}>
            {shown ? "Masquer" : "Voir"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success("Copié"))}
        >
          Copier
        </Button>
      </div>
    </div>
  );
}

/** Panneau de l'organisateur : annoncer, brancher la caméra, envoyer la rediffusion. */
export function LiveStudio({
  eventId,
  startsAt,
  onChange,
}: {
  eventId: string;
  startsAt: string;
  onChange: () => void;
}) {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<Studio>(`/api/events/${eventId}/broadcast`);
    if (res.ok && data) setStudio(data);
  }, [eventId]);

  useEffect(() => {
    const first = setTimeout(() => void load().catch(() => {}), 0);
    const timer = setInterval(() => void load().catch(() => {}), 5_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  async function act(action: "announce" | "cancel" | "prepare" | "end") {
    if (
      action === "end" &&
      !(await askConfirm({ title: "Terminer le direct ?", description: "Le public sera déconnecté.", confirmLabel: "Terminer", destructive: true }))
    )
      return;
    setBusy(true);
    try {
      const { res, data } = await fetchJson<Studio>(`/api/events/${eventId}/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok || !data) toast.error(data?.error ?? "Action impossible");
      else {
        setStudio(data);
        onChange();
      }
    } catch {
      toast.error("Connexion impossible");
    }
    setBusy(false);
  }

  async function upload(file: File) {
    setProgress(0);
    try {
      await sendReplay(eventId, file, setProgress);
      toast.success("Rediffusion en ligne");
      await load();
      onChange();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Envoi impossible");
    }
    setProgress(null);
  }

  async function removeReplay() {
    if (!(await askConfirm({ title: "Retirer la rediffusion ?", confirmLabel: "Retirer", destructive: true }))) return;
    const res = await fetch(`/api/events/${eventId}/replay`, { method: "DELETE" });
    if (!res.ok) toast.error("Suppression impossible");
    await load();
    onChange();
  }

  if (!studio) return null;
  return (
    <section className="mt-5 rounded-2xl border border-border p-4">
      <h2 className="font-heading text-base font-bold">Diffusion (organisateur)</h2>

      {!studio.enabled ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Annonce le direct pour afficher le bouton sur la fiche, puis l’alerte le jour même.
          </p>
          <p className="mt-2 text-sm font-bold">
            Date du direct : {eventDay(startsAt)} à {eventTime(startsAt)} (début de l’événement)
          </p>
          <Button className="mt-3 w-full" disabled={busy} onClick={() => void act("announce")}>
            Annoncer le direct
          </Button>
        </>
      ) : null}

      {studio.enabled && !studio.camera ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            {studio.ended
              ? "Direct terminé."
              : "Caméra professionnelle : prépare l’entrée, puis colle l’adresse et la clé dans ton encodeur (ou OBS)."}
          </p>
          <Button className="mt-3 w-full" disabled={busy || !studio.configured} onClick={() => void act("prepare")}>
            {studio.ended ? "Reprendre le direct" : "Préparer la caméra"}
          </Button>
          {!studio.configured ? (
            <p className="mt-2 text-xs text-muted-foreground">LiveKit n’est pas configuré sur ce serveur.</p>
          ) : null}
        </>
      ) : null}

      {studio.camera ? (
        <>
          <Field label="Adresse (serveur RTMP)" value={studio.camera.url} />
          <Field label="Clé de diffusion — ne la montre à personne" value={studio.camera.key} secret />
          <p className="mt-3 text-sm font-medium">
            {studio.cameraOn
              ? `Image reçue : le public voit le direct (${studio.viewers} connecté${studio.viewers > 1 ? "s" : ""})`
              : "En attente de l’image de la caméra…"}
          </p>
          <Button variant="destructive" className="mt-3 w-full" disabled={busy} onClick={() => void act("end")}>
            Terminer le direct
          </Button>
        </>
      ) : null}

      {studio.enabled && !studio.ended && !studio.cameraOn ? (
        <button
          type="button"
          className="mt-3 block w-full text-center text-xs text-muted-foreground underline"
          disabled={busy}
          onClick={() => void act("cancel")}
        >
          Retirer l’annonce du direct
        </button>
      ) : null}

      <div className="mt-4 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">Rediffusion</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          La vidéo enregistrée par ta caméra (MP4, WebM ou MOV, 6 Go au plus). Seuls ceux qui ont payé la voient.
        </p>
        {studio.hasReplay ? (
          <p className="mt-2 flex items-center justify-between text-sm">
            <span>Rediffusion en ligne</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void removeReplay()}>
              Retirer
            </Button>
          </p>
        ) : null}
        {progress === null ? (
          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            aria-label="Vidéo de la rediffusion"
            className="mt-2 block w-full text-sm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
              e.target.value = "";
            }}
          />
        ) : (
          <p className="mt-2 text-sm font-medium">Envoi en cours : {Math.round(progress * 100)} % (ne ferme pas la page)</p>
        )}
      </div>
    </section>
  );
}
