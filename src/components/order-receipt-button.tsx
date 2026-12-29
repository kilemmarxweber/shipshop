"use client";

import { FileDown, ImageDown, Loader2, ReceiptText } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorText, isCancelError } from "@/lib/errors";
import { A4, exportHtmlAsImage, exportHtmlAsPdf } from "@/lib/export-doc";
import { receiptFromOrder, receiptHtml, receiptTitle } from "@/lib/receipt";
import { cn } from "@/lib/utils";

const PREVIEW_WIDTH = 280;

type Order = Parameters<typeof receiptFromOrder>[0];

/**
 * Reçu de commande (comme l'app mobile) : aperçu A4, puis PDF ou image.
 * Sur téléphone, la feuille de partage s'ouvre (WhatsApp, Fichiers, Photos).
 */
export function OrderReceiptButton({ order, className }: { order: Order; className?: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState<"pdf" | "png" | null>(null);
  const data = useMemo(() => receiptFromOrder(order), [order]);
  const title = receiptTitle(data, locale);

  const html = useMemo(() => {
    if (!open || typeof window === "undefined") return "";
    return receiptHtml(data, locale, window.location.origin);
  }, [open, data, locale]);

  async function onExport(kind: "pdf" | "png") {
    if (!html || exporting) return;
    setExporting(kind);
    const file = `recu-kwetu-shop-${data.ref}`;
    try {
      if (kind === "pdf") await exportHtmlAsPdf(html, file, title);
      else await exportHtmlAsImage(html, file, title);
    } catch (error) {
      if (!isCancelError(error)) toast.error(errorText("download"));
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
        className={cn("h-11 w-full cursor-pointer font-bold", className)}
        onClick={() => {
          setReady(false);
          setOpen(true);
        }}
      >
        <ReceiptText className="size-4" />
        {t("buy.receipt")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-sm">
          <DialogHeader className="items-center pr-8 text-center">
            <DialogTitle className="text-center text-lg font-bold">{title}</DialogTitle>
            <DialogDescription className="text-center">{t("buy.receiptHint")}</DialogDescription>
          </DialogHeader>
          <div
            className="relative mx-auto overflow-hidden rounded-xl shadow-lg ring-1 ring-border"
            style={{ width: PREVIEW_WIDTH, height: Math.round(A4.height * scale) }}
          >
            {html && (
              <iframe
                title={title}
                srcDoc={html}
                onLoad={() => setReady(true)}
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-[#EEF5F1]"
                style={{ width: A4.width, height: A4.height, transform: `scale(${scale})` }}
              />
            )}
            {!ready && (
              <div className="absolute inset-0 grid place-items-center bg-[#EEF5F1]">
                <Loader2 className="size-6 animate-spin text-[#00855A]" />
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
              PDF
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
        </DialogContent>
      </Dialog>
    </>
  );
}
