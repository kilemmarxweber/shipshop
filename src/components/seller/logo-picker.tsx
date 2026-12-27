"use client";

import { useI18n } from "@/components/i18n-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { mediaUploadToastMessage, uploadCompressedMedia } from "@/lib/compress-media";
import { askConfirm } from "@/lib/confirm";
import { cn } from "@/lib/utils";
import { ImageIcon, Loader2, Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

/**
 * Logo d'une boutique : petit rond à droite du titre, sans libellé. Un clic
 * choisit l'image ; avec un logo, on peut aussi le retirer.
 */
export function LogoPicker({
  url,
  onChange,
  onBusy,
}: {
  url: string | null;
  /** Promesse : le rond reste en attente jusqu'à la fin (enregistrement). */
  onChange: (next: string | null) => void | Promise<void>;
  /** Envoi en cours : bloquer l'enregistrement du formulaire. */
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    onBusy?.(true);
    try {
      await task();
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  function pick(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Choisis une image (JPG, PNG, WebP…)");
      return;
    }
    void run(async () => {
      await onChange((await uploadCompressedMedia(file, "avatar")).url);
    });
  }

  const choose = () => input.current?.click();
  const className =
    "ss-press relative grid size-12 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default";
  const body = (
    <>
      <span
        className={cn(
          "grid size-12 place-items-center overflow-hidden rounded-full bg-[rgba(127,127,140,0.14)]",
          !url && "border-[1.5px] border-dashed border-muted-foreground",
        )}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="size-full object-cover" />
        ) : busy ? null : (
          <ImageIcon aria-hidden className="size-5 text-muted-foreground" />
        )}
      </span>
      {busy ? (
        <span
          className={cn(
            "absolute inset-0 grid place-items-center rounded-full",
            url ? "bg-black/45 text-white" : "text-primary",
          )}
        >
          <Loader2 aria-hidden className="size-5 animate-spin" />
        </span>
      ) : (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground">
          {url ? <Pencil aria-hidden className="size-2.5" /> : <Plus aria-hidden className="size-3" />}
        </span>
      )}
    </>
  );

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) pick(file);
        }}
      />
      {url ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            aria-label="Changer le logo"
            className={className}
          >
            {body}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={choose}>Changer le logo</DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() =>
                void askConfirm({ title: "Retirer le logo ?", confirmLabel: "Retirer" }).then((sure) => {
                  if (sure) void run(async () => onChange(null));
                })
              }
            >
              Retirer le logo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          disabled={busy}
          aria-busy={busy || undefined}
          aria-label="Choisir un logo"
          onClick={choose}
          className={className}
        >
          {body}
        </button>
      )}
    </>
  );
}
