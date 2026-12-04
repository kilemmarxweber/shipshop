/**
 * Export des documents A4 (affiche QR, reçu) en PDF ou en image, à
 * l'identique sur iOS, Android et ordinateur (port de `ShipShop/src/export-doc.ts`).
 *
 * Le gabarit HTML est rendu dans un iframe hors écran, capturé en haute
 * définition (html2canvas-pro), puis :
 * - PDF : une page A4 pleine page, sans en-tête ni numéro (pas de boîte
 *   d'impression : `iframe.print()` imprime toute la page sur iOS Safari) ;
 * - image : PNG.
 * Sur téléphone, la feuille de partage s'ouvre (WhatsApp, Fichiers,
 * Photos…) ; sinon, ou si le navigateur la refuse, le fichier est téléchargé.
 */
import { base64ToBytes, jpegToPdf } from "@/lib/pdf-image";
import { isCancelError } from "@/lib/errors";

/** A4 en pixels CSS (96 dpi). */
export const A4 = { width: 794, height: 1123 } as const;

/** Safari iOS refuse les canvas de plus de ~16,7 Mpx. */
const MAX_CANVAS_PX = 16_000_000;
const TARGET_WIDTH_PX = 1800;
const LOAD_TIMEOUT_MS = 10_000;

export function safeFileName(value: string) {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^\w.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "shipshop"
  );
}

export function escapeHtml(value: string | null | undefined) {
  return (value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T) {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/** Rend le HTML dans un iframe invisible et attend images + polices. */
async function mountDocument(html: string, height: number) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // Hors écran mais à taille réelle (un iframe 0×0 ne se met pas en page).
  frame.style.cssText = `position:fixed;left:-${A4.width + 100}px;top:0;width:${A4.width}px;height:${height}px;border:0;opacity:0;pointer-events:none;`;
  const loaded = new Promise<void>((resolve) => {
    frame.onload = () => resolve();
  });
  frame.srcdoc = html;
  document.body.appendChild(frame);
  await withTimeout(loaded, LOAD_TIMEOUT_MS, undefined);
  const doc = frame.contentDocument;
  if (!doc?.body) {
    frame.remove();
    throw new Error("document");
  }
  const pending: Promise<unknown>[] = Array.from(doc.images).map((img) =>
    img.decode().catch(() => undefined),
  );
  if (doc.fonts?.ready) pending.push(doc.fonts.ready.catch(() => undefined));
  await withTimeout(Promise.all(pending).then(() => undefined), LOAD_TIMEOUT_MS, undefined);
  return { frame, doc };
}

async function renderCanvas(html: string, height = A4.height) {
  const { default: html2canvas } = await import("html2canvas-pro");
  const { frame, doc } = await mountDocument(html, height);
  try {
    const target = (doc.querySelector("[data-export-root]") as HTMLElement | null) ?? doc.body;
    const box = target.getBoundingClientRect();
    const width = box.width || A4.width;
    const tall = Math.max(box.height, target.scrollHeight) || height;
    const ideal = Math.min(4, Math.max(2, TARGET_WIDTH_PX / width));
    const scale = Math.min(ideal, Math.sqrt(MAX_CANVAS_PX / (width * tall)));
    return await html2canvas(target, {
      useCORS: true,
      scale,
      backgroundColor: "#ffffff",
      logging: false,
      windowWidth: A4.width,
      windowHeight: height,
    });
  } finally {
    frame.remove();
  }
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("canvas"))), type, quality);
  });
}

function prefersShareSheet() {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  // Firefox exige un lien attaché au document.
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Feuille de partage du téléphone si possible (iOS / Android), sinon
 * téléchargement. Une annulation de l'utilisateur n'est pas une erreur.
 */
export async function shareOrDownload(blob: Blob, fileName: string, title: string) {
  const file = new File([blob], fileName, { type: blob.type });
  if (prefersShareSheet() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      if (isCancelError(error)) return;
      // Safari : le geste utilisateur a expiré pendant le rendu → téléchargement.
    }
  }
  downloadBlob(blob, fileName);
}

/** Capture le gabarit et produit un PDF A4 d'une page. */
export async function htmlToPdfBlob(html: string) {
  const canvas = await renderCanvas(html);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
  const jpeg = base64ToBytes(dataUrl.split(",")[1] ?? "");
  const pdf = jpegToPdf(jpeg, canvas.width, canvas.height);
  return new Blob([pdf as BlobPart], { type: "application/pdf" });
}

export async function htmlToPngBlob(html: string) {
  const canvas = await renderCanvas(html);
  return canvasBlob(canvas, "image/png");
}

export async function exportHtmlAsPdf(html: string, fileName: string, title: string) {
  const blob = await htmlToPdfBlob(html);
  await shareOrDownload(blob, `${safeFileName(fileName)}.pdf`, title);
}

export async function exportHtmlAsImage(html: string, fileName: string, title: string) {
  const blob = await htmlToPngBlob(html);
  await shareOrDownload(blob, `${safeFileName(fileName)}.png`, title);
}
