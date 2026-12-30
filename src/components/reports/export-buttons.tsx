"use client";

import { useState } from "react";
import { FileSpreadsheet, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { shareOrDownload } from "@/lib/export-doc";
import { fetchJson } from "@/lib/fetch-json";

export type ReportName = "seller" | "platform" | "demand" | "payments" | "transactions";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Le navigateur imprime la page du rapport seule ; « Enregistrer en PDF » s'y choisit. */
function printHtml(html: string) {
  return new Promise<void>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) {
        frame.remove();
        reject(new Error("Impression impossible dans ce navigateur."));
        return;
      }
      win.focus();
      win.print();
      setTimeout(() => frame.remove(), 60_000);
      resolve();
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

/** `query` : la période et les filtres affichés, pour exporter ce qu'on voit. */
export function ExportButtons({ report, query }: { report: ReportName; query: string }) {
  const [busy, setBusy] = useState<"pdf" | "xlsx" | null>(null);

  async function run(format: "pdf" | "xlsx") {
    setBusy(format);
    try {
      const tz = new Date().getTimezoneOffset();
      const { res, data } = await fetchJson<{
        error?: string;
        fileName?: string;
        html?: string;
        xlsx?: string;
      }>(`/api/reports/export?report=${report}&format=${format}&tz=${tz}${query ? `&${query}` : ""}`);
      if (!res.ok) throw new Error(data?.error ?? "Export impossible");
      if (format === "pdf" && data?.html) {
        await printHtml(data.html);
      } else if (format === "xlsx" && data?.xlsx) {
        const bytes = Uint8Array.from(atob(data.xlsx), (char) => char.charCodeAt(0));
        const fileName = data.fileName ?? "rapport.xlsx";
        await shareOrDownload(new Blob([bytes], { type: XLSX_MIME }), fileName, fileName);
      } else {
        throw new Error("Export impossible");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export impossible");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void run("pdf")}>
        {busy === "pdf" ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
        Imprimer / PDF
      </Button>
      <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void run("xlsx")}>
        {busy === "xlsx" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <FileSpreadsheet className="size-4" />
        )}
        Excel
      </Button>
    </div>
  );
}
