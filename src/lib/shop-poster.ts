/**
 * Affiche A4 « Scanne-moi » d'une boutique (même gabarit que l'app mobile,
 * `ShipShop/src/shop-poster.ts`). Rendu en HTML autonome : aperçu dans une
 * iframe et impression / PDF par le navigateur.
 */
import { shopPosterQrUrl } from "@/lib/shop-qr";

export const A4 = { width: 794, height: 1123 } as const;
const BASE_WIDTH = 360;

const COLORS = {
  orange: "#FF6600",
  green: "#00C853",
  body: "#050505",
} as const;

export type ShopPosterData = {
  name: string;
  url: string;
  logoUrl?: string | null;
  /** « Vérifiée » seulement si le KYC du vendeur est approuvé. */
  verified: boolean;
  description?: string | null;
  location?: string | null;
};

export type ShopPosterText = {
  badgeVerified: string;
  badge: string;
  scan: string;
  pitch: string;
  steps: [string, string, string];
  slogan: string;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function absolute(url: string | null | undefined, origin: string) {
  if (!url) return null;
  if (/^https?:\/\//.test(url) || url.startsWith("data:")) return url;
  return `${origin}${url.startsWith("/") ? url : `/${url}`}`;
}

export function posterShortUrl(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function posterPitch(data: ShopPosterData, fallback: string) {
  const text = data.description?.replace(/\s+/g, " ").trim();
  if (!text) return fallback;
  return text.length > 96 ? `${text.slice(0, 93).trimEnd()}…` : text;
}

export function shopPosterHtml(data: ShopPosterData, text: ShopPosterText, origin: string) {
  const k = A4.width / BASE_WIDTH;
  const s = (n: number) => `${(n * k).toFixed(2)}px`;
  const logo = absolute(data.logoUrl, origin);
  const mascot = `${origin}/fox-emoji.jpg`;
  const qr = shopPosterQrUrl(data.url, 600);
  const location = data.location?.replace(/\s+/g, " ").trim() || posterShortUrl(data.url);
  const stepColors = [COLORS.orange, COLORS.green, COLORS.orange];
  const check = `<svg viewBox="0 0 24 24" width="${s(11)}" height="${s(11)}"><path fill="#fff" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>`;
  const pin = `<svg viewBox="0 0 24 24" width="${s(14)}" height="${s(14)}"><path fill="#fff" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`;
  const steps = text.steps
    .map((label, index) => {
      const color = stepColors[index];
      const prev = index > 0 ? `<i class="line l" style="background:${color}"></i>` : "";
      const after = index < 2 ? `<i class="line r" style="background:${stepColors[index + 1]}"></i>` : "";
      return `<div class="step">${prev}${after}<span class="num" style="background:${color}">${index + 1}</span><span class="lbl">${escapeHtml(label)}</span></div>`;
    })
    .join("");

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"/>
<title>${escapeHtml(data.name)} · ShipShop</title>
<style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { width: ${A4.width}px; height: ${A4.height}px; overflow: hidden; }
body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.poster { width: ${A4.width}px; height: ${A4.height}px; display: flex; flex-direction: column; background: ${COLORS.body}; overflow: hidden; }
.head { background: ${COLORS.orange}; padding: ${s(16)} ${s(18)}; display: flex; align-items: center; gap: ${s(12)}; }
.head .txt { flex: 1; min-width: 0; }
.badge { display: flex; align-items: center; gap: ${s(5)}; color: #fff; font-size: ${s(9.5)}; font-weight: 800; letter-spacing: ${s(1)}; opacity: .95; }
.name { color: #fff; font-size: ${s(28)}; font-weight: 900; line-height: 1.05; margin-top: ${s(4)}; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.logo { width: ${s(48)}; height: ${s(48)}; border-radius: 50%; border: ${s(3)} solid #fff; object-fit: cover; background: #fff; flex: none; }
.body { flex: 1; min-height: 0; padding: ${s(14)} ${s(18)}; display: flex; flex-direction: column; }
.intro { display: flex; gap: ${s(10)}; align-items: flex-start; }
.intro .txt { flex: 1; }
.title { color: #fff; font-size: ${s(26)}; font-weight: 900; }
.pitch { color: rgba(255,255,255,.82); font-size: ${s(12)}; line-height: 1.4; margin-top: ${s(6)}; }
.mascot { width: ${s(64)}; height: ${s(64)}; border-radius: 50%; object-fit: cover; flex: none; }
.qrwrap { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.qrbox { position: relative; background: #fff; border: ${s(4)} solid ${COLORS.orange}; border-radius: ${s(20)}; padding: ${s(10)}; }
.qrbox img { display: block; width: ${s(124)}; height: ${s(124)}; }
.dot { position: absolute; left: 50%; top: 50%; width: ${s(36)}; height: ${s(36)}; margin: -${s(18)} 0 0 -${s(18)}; border-radius: 50%; background: ${COLORS.green}; border: ${s(3)} solid #fff; color: #fff; font-weight: 900; font-size: ${s(18)}; line-height: 1; display: flex; align-items: center; justify-content: center; }
.url { color: rgba(255,255,255,.6); font-size: ${s(10)}; margin-top: ${s(8)}; }
.steps { display: flex; margin-top: ${s(12)}; }
.step { position: relative; flex: 1; display: flex; flex-direction: column; align-items: center; }
.line { position: absolute; top: ${s(14.5)}; height: ${s(3)}; width: 50%; opacity: .8; }
.line.l { left: 0; } .line.r { right: 0; }
.num { position: relative; width: ${s(32)}; height: ${s(32)}; border-radius: 50%; border: ${s(3)} solid ${COLORS.body}; display: flex; align-items: center; justify-content: center; font-size: ${s(15)}; line-height: 1; font-weight: 900; color: #fff; }
.lbl { color: #fff; font-size: ${s(10.5)}; line-height: ${s(13)}; font-weight: 800; text-align: center; margin-top: ${s(5)}; }
.foot { background: ${COLORS.green}; padding: ${s(12)} ${s(18)} ${s(14)}; }
.loc { display: flex; align-items: center; gap: ${s(5)}; color: #fff; font-size: ${s(14)}; font-weight: 900; }
.slogan { color: #fff; font-size: ${s(12.5)}; font-weight: 800; font-style: italic; margin-top: ${s(8)}; }
</style></head><body><div class="poster">
<div class="head"><div class="txt">
<div class="badge">${data.verified ? check : ""}${escapeHtml(data.verified ? text.badgeVerified : text.badge)}</div>
<div class="name">${escapeHtml(data.name)}</div></div>
${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt=""/>` : ""}</div>
<div class="body">
<div class="intro"><div class="txt"><div class="title">${escapeHtml(text.scan)}</div><div class="pitch">${escapeHtml(posterPitch(data, text.pitch))}</div></div>
<img class="mascot" src="${escapeHtml(mascot)}" alt=""/></div>
<div class="qrwrap"><div class="qrbox"><img src="${escapeHtml(qr)}" alt="QR"/><div class="dot">S</div></div>
<div class="url">${escapeHtml(posterShortUrl(data.url))}</div></div>
<div class="steps">${steps}</div>
</div>
<div class="foot"><div class="loc">${pin}${escapeHtml(location)}</div>
<div class="slogan">${escapeHtml(text.slogan)}</div></div>
</div></body></html>`;
}
