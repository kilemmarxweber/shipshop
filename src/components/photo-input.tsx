"use client";

import { useI18n } from "@/components/i18n-provider";
import { mediaUploadToastMessage, uploadCompressedMedia } from "@/lib/compress-media";
import { askConfirm } from "@/lib/confirm";
import { Camera, Loader2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

/** Photos de preuve : envoyées tout de suite, à retirer avant l'envoi du formulaire. */
export function PhotoInput({
  photos,
  onChange,
  label,
  max = 1,
  camera = false,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
  label: string;
  max?: number;
  /** Ouvre l'appareil photo du téléphone, sans passer par la galerie. */
  camera?: boolean;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function add(files: File[]) {
    setBusy(true);
    let sent = photos;
    try {
      for (const file of files.slice(0, max - photos.length)) {
        sent = [...sent, (await uploadCompressedMedia(file, "document")).url];
        onChange(sent);
      }
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {photos.map((url, index) => (
        <span key={url} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Photo ${index + 1}`} className="size-14 rounded-lg object-cover" />
          <button
            type="button"
            onClick={() =>
              void askConfirm({ title: "Retirer la photo ?", confirmLabel: "Retirer" }).then((sure) => {
                if (sure) onChange(photos.filter((photo) => photo !== url));
              })
            }
            aria-label={`Retirer la photo ${index + 1}`}
            className="absolute -top-2 -right-2 grid size-7 cursor-pointer place-items-center rounded-full border border-border bg-background"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </span>
      ))}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        multiple={max > 1}
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void add(files);
        }}
      />
      {photos.length < max ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex min-h-12 flex-1 cursor-pointer items-center gap-2.5 rounded-[14px] border border-dashed border-border px-3 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
        >
          {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Camera aria-hidden className="size-5" />}
          {busy ? "Envoi de la photo…" : label}
        </button>
      ) : null}
    </div>
  );
}

/** Photos jointes à un dossier, à ouvrir en grand. */
export function PhotoRow({ photos }: { photos?: string[] }) {
  if (!photos?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {photos.map((url, index) => (
        <a key={url} href={url} target="_blank" rel="noreferrer" aria-label={`Ouvrir la photo ${index + 1}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" className="size-16 rounded-lg border border-border object-cover" />
        </a>
      ))}
    </div>
  );
}
