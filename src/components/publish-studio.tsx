"use client";

/** Étape 1 de « Publier un article » : studio plein écran, comme `ArticleStudio` dans l'app. */
import { useBackLevel } from "@/components/back-nav-context";
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  CircleDashed,
  Images,
  Loader2,
  Music2,
  Plus,
  SlidersHorizontal,
  Video,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MediaUploaderHandle } from "@/components/media-uploader";
import { MediaThumb } from "@/components/media-thumb";
import { SellSteps } from "@/components/sell-steps";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { askConfirm } from "@/lib/confirm";
import { iosInlineVideo } from "@/lib/ios-inline-video";
import { isVideoUrl } from "@/lib/media";
import { cn } from "@/lib/utils";

type Props = {
  shops: { id: string; name: string; logoUrl?: string | null }[];
  shopId: string;
  onShopId: (id: string) => void;
  images: string[];
  onImages: (next: string[]) => void;
  max: number;
  busy: boolean;
  hasSound: boolean;
  uploader: RefObject<MediaUploaderHandle | null>;
  onBack: () => void;
  onMontage: () => void;
  onStory: () => void;
  onNext: () => void;
  /** `MediaUploader` : reste monté (envoi en cours), affiché par « Gérer ». */
  children: ReactNode;
};

export function PublishStudio({
  shops,
  shopId,
  onShopId,
  images,
  onImages,
  max,
  busy,
  hasSound,
  uploader,
  onBack,
  onMontage,
  onStory,
  onNext,
  children,
}: Props) {
  const [selected, setSelected] = useState(0);
  const [muted, setMuted] = useState(true);
  const [managing, setManaging] = useState(false);
  useBackLevel(managing, () => setManaging(false));
  const shop = shops.find((item) => item.id === shopId) ?? shops[0];
  const current = images[Math.min(selected, images.length - 1)];
  const video = current ? isVideoUrl(current) : false;
  const full = images.length >= max;
  /** Rien à retoucher : ni outils, ni son, ni « Suivant ». */
  const empty = !current;

  const shopMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        aria-label="Choisir le Business"
        className={cn(
          "flex h-9 max-w-[38%] shrink-0 cursor-pointer items-center gap-1 rounded-full pr-2 pl-1 text-xs font-bold",
          empty ? "border border-border bg-card" : "bg-black/55",
        )}
      >
        <ShopDot shop={shop} />
        {/* Petit écran : la pastille seule, pour laisser le titre entier. */}
        <span className={cn("truncate", empty && "max-[379px]:hidden")}>{shop?.name}</span>
        <ChevronDown className="size-3.5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {shops.map((item) => (
          <DropdownMenuItem key={item.id} onClick={() => onShopId(item.id)} className={cn("gap-2 font-bold", item.id === shop?.id && "text-primary")}>
            <ShopDot shop={item} />
            <span className="truncate">{item.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return createPortal(
    <div
      className={cn(
        "app-sheet-width fixed inset-0 z-[45] flex flex-col overflow-hidden",
        empty ? "sell-pane bg-background text-foreground" : "bg-black text-white",
      )}
    >
      {current ? (
        video ? (
          <video
            key={current}
            src={current}
            className="absolute inset-0 size-full object-contain"
            autoPlay
            loop
            muted={muted}
            {...iosInlineVideo}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={current} alt="" className="absolute inset-0 size-full object-contain" />
        )
      ) : null}

      {empty ? (
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center gap-2">
            <button type="button" onClick={onBack} aria-label="Retour" className="grid size-11 shrink-0 cursor-pointer place-items-center">
              <ChevronLeft className="size-[26px]" />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-center text-lg font-extrabold">Vendre un article</h1>
            {shopMenu}
          </div>

          <SellSteps step={1} />

          <div className="flex flex-1 flex-col items-center justify-center gap-2.5 rounded-[22px] border border-border bg-card px-4 py-6 text-center">
            <span className="grid size-16 place-items-center rounded-full bg-[#FF5A1F]/15 text-[#FF5A1F]">
              <Images className="size-8" aria-hidden />
            </span>
            <p className="text-lg font-extrabold">Ajoute des photos ou vidéos</p>
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              Jusqu’à {max}. Le montage et le son arrivent ensuite.
            </p>
            <div className="mt-4 flex items-end justify-center gap-6">
              <Capture Icon={Video} label="Vidéo" onClick={() => uploader.current?.video()} disabled={busy} />
              <Capture Icon={busy ? Loader2 : Plus} label="Galerie" main spin={busy} onClick={() => uploader.current?.pick()} disabled={busy} />
              <Capture Icon={Camera} label="Photo" onClick={() => uploader.current?.photo()} disabled={busy} />
            </div>
            {busy ? (
              <p role="status" className="mt-2 flex items-center gap-2 text-xs font-bold">
                <Loader2 className="size-3.5 animate-spin" /> Envoi du média…
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <div className="relative flex items-center gap-2 px-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <button type="button" onClick={onBack} aria-label="Retour" className="grid size-11 shrink-0 cursor-pointer place-items-center">
              <ChevronLeft className="size-[26px] drop-shadow" />
            </button>
            <button
              type="button"
              onClick={onMontage}
              disabled={!current || busy}
              className="mx-auto flex h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-full bg-black/55 px-3.5 text-[13px] font-bold disabled:opacity-50"
            >
              <Music2 className="size-4 shrink-0" />
              <span className="truncate">{hasSound ? "Son ajouté" : "Ajouter un son"}</span>
            </button>
            {shopMenu}
          </div>

          {current ? (
            <div className="absolute top-24 right-1.5 flex flex-col items-center gap-1.5">
              {video ? (
                <Tool Icon={muted ? VolumeX : Volume2} label={muted ? "Activer le son" : "Couper le son"} onClick={() => setMuted((value) => !value)} />
              ) : null}
              <Tool Icon={WandSparkles} label="Montage" onClick={onMontage} disabled={busy} />
              <Tool Icon={CircleDashed} label="Ma story" onClick={onStory} />
              <Tool Icon={SlidersHorizontal} label="Gérer" onClick={() => setManaging(true)} />
            </div>
          ) : null}

          <div className="flex-1" />

          <div className="relative flex flex-col gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {busy ? (
              <p role="status" className="mx-auto flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-xs font-bold">
                <Loader2 className="size-3.5 animate-spin" /> Envoi du média…
              </p>
            ) : null}
            {current ? (
              <div className="flex min-h-16 items-center gap-2 overflow-x-auto py-1">
                {images.map((src, index) => (
                  <div key={`${src}-${index}`} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelected(index)}
                      aria-label={`Média ${index + 1}`}
                      aria-pressed={src === current}
                      className={cn("block size-14 cursor-pointer overflow-hidden rounded-[10px] border-2", src === current ? "border-white" : "border-transparent")}
                    >
                      <MediaThumb src={src} className="size-full object-cover" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void askConfirm({ title: "Retirer ce média ?", confirmLabel: "Retirer" }).then((sure) => {
                          if (sure) onImages(images.filter((_, i) => i !== index));
                        })
                      }
                      disabled={busy}
                      aria-label={`Retirer le média ${index + 1}`}
                      className="absolute top-[3px] right-[3px] grid size-5 cursor-pointer place-items-center rounded-full border border-white/55 bg-black/70"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
                {full ? null : (
                  <button
                    type="button"
                    onClick={() => uploader.current?.pick()}
                    disabled={busy}
                    aria-label="Ajouter un média"
                    className="grid size-14 shrink-0 cursor-pointer place-items-center rounded-[10px] border-[1.5px] border-[#FF6600] bg-black disabled:opacity-50"
                  >
                    <Images className="size-5" />
                  </button>
                )}
              </div>
            ) : null}
            <div className="flex gap-2">
              <button type="button" onClick={onStory} className="h-12 flex-[0.92] cursor-pointer rounded-full border border-white/30 bg-white/10 text-sm font-extrabold">
                Ma story
              </button>
              <button
                type="button"
                onClick={onNext}
                disabled={!current || busy || !shopId}
                className="h-12 flex-1 cursor-pointer rounded-full bg-gradient-to-r from-[#FF6600] to-[#FF7A00] text-sm font-extrabold text-black disabled:opacity-45"
              >
                Suivant
              </button>
            </div>
          </div>
        </>
      )}

      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-10 max-h-[75%] overflow-y-auto rounded-t-3xl bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground",
          !managing && "hidden",
        )}
      >
        <div className="mb-3 flex items-center justify-between">
          <p className="font-extrabold">Gérer les médias</p>
          <button type="button" onClick={() => setManaging(false)} aria-label="Fermer" className="grid size-9 cursor-pointer place-items-center">
            <X className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ShopDot({ shop }: { shop?: { name: string; logoUrl?: string | null } }) {
  return (
    <span className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-white/20 text-xs font-bold">
      {shop?.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={shop.logoUrl} alt="" className="size-full object-cover" />
      ) : (
        shop?.name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

function Tool({ Icon, label, onClick, disabled }: { Icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className="grid size-[38px] cursor-pointer place-items-center rounded-full bg-black/55 disabled:opacity-50">
      <Icon className="size-5" />
    </button>
  );
}

function Capture({ Icon, label, main, spin, onClick, disabled }: { Icon: LucideIcon; label: string; main?: boolean; spin?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex cursor-pointer flex-col items-center gap-2 text-xs font-bold disabled:opacity-60">
      <span
        className={cn(
          "grid place-items-center rounded-full border transition active:scale-95",
          main ? "size-20 border-[#FF7A00] bg-[#FF6600] text-black shadow-[0_0_24px_rgba(255,102,0,0.55)]" : "size-14 border-border bg-muted",
        )}
      >
        <Icon className={cn(main ? "size-9" : "size-6", spin && "animate-spin")} />
      </span>
      {label}
    </button>
  );
}
