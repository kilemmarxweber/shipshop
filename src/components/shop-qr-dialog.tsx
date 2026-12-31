"use client";

import { FileDown, ImageDown, Loader2, QrCode, Share2 } from "lucide-react";
import { useMemo, useState } from "react";

import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { trustWords, type ShopKind } from "@/lib/business/shop-words";
import { isCancelError } from "@/lib/errors";
import { exportHtmlAsImage, exportHtmlAsPdf } from "@/lib/export-doc";
import { A4, shopPosterHtml } from "@/lib/shop-poster";
import { shopQrImageUrl } from "@/lib/shop-qr";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const PREVIEW_WIDTH = 280;

function absoluteUrl(url: string) {
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (typeof window === "undefined") return url;
  return `${window.location.origin}${url.startsWith("/") ? url : `/${url}`}`;
}

async function shareQrFile(imageUrl: string, name: string, pageUrl: string) {
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error("qr");
  const blob = await response.blob();
  const file = new File([blob], "boutique-qr.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: name, text: pageUrl });
    return;
  }
  if (navigator.share) {
    await navigator.share({ title: name, text: pageUrl, url: pageUrl });
    return;
  }
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = "boutique-qr.png";
  link.click();
  URL.revokeObjectURL(href);
}

/**
 * Code QR de la boutique, présenté comme l'affiche A4 de l'app mobile
 * (« Scanne-moi ! », 3 étapes, lieu) : aperçu, impression / PDF et partage.
 */
export function ShopQrButton({
  url,
  name,
  className,
  verified = false,
  logoUrl,
  description,
  location,
  kind,
}: {
  url: string;
  name: string;
  className?: string;
  verified?: boolean;
  logoUrl?: string | null;
  description?: string | null;
  location?: string | null;
  /** Type de Business : « pharmacie vérifiée »… (textes français). */
  kind?: ShopKind | null;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState<"pdf" | "png" | null>(null);
  const pageUrl = absoluteUrl(url);
  const imageUrl = shopQrImageUrl(pageUrl, 720);

  const html = useMemo(() => {
    if (!open || typeof window === "undefined") return "";
    const words = locale === "fr" ? trustWords(kind) : null;
    return shopPosterHtml(
      { name, url: pageUrl, logoUrl, verified, description, location },
      {
        badgeVerified: words?.verifiedBy ?? t("shop.posterBadgeVerified"),
        badge: words?.onKuetu ?? t("shop.posterBadge"),
        scan: t("shop.posterScan"),
        pitch: words?.pitch ?? t("shop.posterPitch"),
        steps: [t("shop.posterStep1"), t("shop.posterStep2"), t("shop.posterStep3")],
        slogan: t("shop.posterSlogan"),
      },
      window.location.origin,
    );
  }, [open, name, pageUrl, logoUrl, verified, description, location, t, locale, kind]);

  async function onShare() {
    if (sharing) return;
    setSharing(true);
    try {
      await shareQrFile(imageUrl, name, pageUrl);
    } catch (error) {
      if (isCancelError(error)) return;
      toast.error(t("common.copyImpossible"));
    } finally {
      setSharing(false);
    }
  }

  async function onExport(kind: "pdf" | "png") {
    if (!html || exporting) return;
    setExporting(kind);
    const file = `affiche-${name}`;
    try {
      if (kind === "pdf") await exportHtmlAsPdf(html, file, name);
      else await exportHtmlAsImage(html, file, name);
    } catch (error) {
      if (!isCancelError(error)) toast.error(t("common.copyImpossible"));
    } finally {
      setExporting(null);
    }
  }

  const scale = PREVIEW_WIDTH / A4.width;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className={cn("size-9 shrink-0 cursor-pointer", className)}
        aria-label={t("shop.qr")}
        title={t("shop.qr")}
        onClick={() => {
          setReady(false);
          setOpen(true);
        }}
      >
        <QrCode className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-sm">
          <DialogHeader className="items-center pr-8 text-center">
            <DialogTitle className="text-center text-lg font-bold">{name}</DialogTitle>
            <DialogDescription className="text-center">{t("shop.posterHint")}</DialogDescription>
          </DialogHeader>
          <div
            className="relative mx-auto overflow-hidden rounded-xl shadow-lg ring-1 ring-border"
            style={{ width: PREVIEW_WIDTH, height: Math.round(A4.height * scale) }}
          >
            {html && (
              <iframe
                title={`${t("shop.qr")} · ${name}`}
                srcDoc={html}
                onLoad={() => setReady(true)}
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-[#050505]"
                style={{ width: A4.width, height: A4.height, transform: `scale(${scale})` }}
              />
            )}
            {!ready && (
              <div className="absolute inset-0 grid place-items-center bg-[#050505]">
                <Loader2 className="size-6 animate-spin text-white/70" />
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              className="h-12 cursor-pointer font-bold"
              disabled={!ready || exporting !== null}
              onClick={() => void onExport("pdf")}
            >
              {exporting === "pdf" ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />}
              {t("shop.posterPdf")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 cursor-pointer font-bold"
              disabled={!ready || exporting !== null}
              onClick={() => void onExport("png")}
            >
              {exporting === "png" ? <Loader2 className="size-4 animate-spin" /> : <ImageDown className="size-4" />}
              {t("shop.posterImage")}
            </Button>
          </div>
          <Button
            type="button"
            variant="ghost"
            className="h-11 cursor-pointer font-bold"
            disabled={sharing}
            onClick={() => void onShare()}
          >
            <Share2 className="size-4" />
            {t("shop.shareQr")}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
