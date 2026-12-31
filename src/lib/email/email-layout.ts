import { getEmailLogoSrc } from "./email-logo";

import { getAppName } from "@/lib/app-name";
import { currentBrand } from "@/lib/brand";
import { escapeHtml } from "@/lib/html-escape";

export { escapeHtml };

/**
 * Couleurs Kuetu Shop (mêmes valeurs que l'app : BRAND dans src/theme.ts).
 * Les e-mails n'ont pas de variables CSS : tout est écrit en clair, en ligne.
 */
export const EMAIL_COLORS = {
  orange: "#FF6600",
  orangeHot: "#FF7A00",
  orangeTint: "#FFF3EA",
  orangeLine: "#FFD2B3",
  green: "#00C853",
  greenDeep: "#00855A",
  greenTint: "#E8F8EF",
  greenLine: "#B5E9CC",
  night: "#0A0A0F",
  ink: "#0F0F16",
  text: "#33334A",
  muted: "#6B6B80",
  faint: "#9A9AAE",
  canvas: "#F3F3F7",
  card: "#FFFFFF",
  line: "#E6E6EE",
  amber: "#9A5B00",
  amberTint: "#FFF6E5",
  amberLine: "#F7D59B",
  red: "#B42318",
  redTint: "#FEF0EF",
  redLine: "#F5BDB8",
} as const;

const C = EMAIL_COLORS;
const FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace";

/** Ton du message : pastille au-dessus du titre et encadrés. */
export type EmailTone = "brand" | "success" | "warning" | "danger";

const TONE: Record<EmailTone, { tint: string; line: string; fg: string; badge: string }> = {
  brand: { tint: C.orangeTint, line: C.orangeLine, fg: "#B34700", badge: "Kuetu Shop" },
  success: { tint: C.greenTint, line: C.greenLine, fg: C.greenDeep, badge: "✓ Confirmé" },
  warning: { tint: C.amberTint, line: C.amberLine, fg: C.amber, badge: "⚠ Sécurité" },
  danger: { tint: C.redTint, line: C.redLine, fg: C.red, badge: "⚠ Urgent" },
};

export function appDisplayName() {
  return getAppName();
}

export function publicAppUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    process.env.BETTER_AUTH_URL?.replace(/\/$/, "") ||
    "http://localhost:3000"
  );
}

export function getEmailContactInfo() {
  const name = currentBrand(process.env.CONTACT_NAME?.trim() || appDisplayName());
  const email =
    process.env.CONTACT_EMAIL?.trim() ||
    process.env.SMTP_USER?.trim() ||
    "";
  const phone = process.env.CONTACT_PHONE?.trim() || "";
  return { name, email, phone, logoUrl: getEmailLogoSrc() };
}

/** Tableau libellé / valeur (récapitulatif, identifiants…). */
export function emailInfoCard(
  rows: Array<{ label: string; valueHtml: string }>,
): string {
  const items = rows
    .map(
      (row, index) => `
        <tr>
          <td style="padding:12px 16px;${index ? `border-top:1px solid ${C.line};` : ""}font:500 13px/1.4 ${FONT};color:${C.muted};width:42%;vertical-align:top;">${escapeHtml(row.label)}</td>
          <td style="padding:12px 16px;${index ? `border-top:1px solid ${C.line};` : ""}font:700 14px/1.4 ${FONT};color:${C.ink};vertical-align:top;">${row.valueHtml}</td>
        </tr>`,
    )
    .join("");
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:${C.canvas};border:1px solid ${C.line};border-radius:16px;margin:0 0 24px;">
      ${items}
    </table>`;
}

/** Valeur à recopier (mot de passe provisoire…), mise en évidence. */
export function emailSecretValue(value: string): string {
  return `<span style="display:inline-block;background:${C.orangeTint};border:1px solid ${C.orangeLine};border-radius:10px;padding:8px 12px;font:700 15px/1.2 ${MONO};letter-spacing:.04em;color:${C.ink};">${escapeHtml(value)}</span>`;
}

/** Code de sécurité : grand, centré, facile à recopier. */
export function emailCodeBlock(code: string, minutes?: number | null): string {
  const spaced = escapeHtml(code.trim());
  const validity = minutes
    ? `<div style="margin-top:10px;font:600 13px/1.4 ${FONT};color:${C.muted};">Valable ${minutes} minutes</div>`
    : "";
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;">
      <tr>
        <td align="center" style="background:${C.orangeTint};border:1px solid ${C.orangeLine};border-radius:18px;padding:22px 16px;">
          <div style="font:700 12px/1.2 ${FONT};letter-spacing:.12em;text-transform:uppercase;color:#B34700;">Ton code</div>
          <div style="margin-top:10px;font:800 34px/1.1 ${MONO};letter-spacing:10px;color:${C.ink};">${spaced}</div>
          ${validity}
        </td>
      </tr>
    </table>`;
}

/** Encadré d'information, de réussite ou d'avertissement. */
export function emailNotice(text: string, tone: EmailTone = "brand"): string {
  const t = TONE[tone];
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
      <tr>
        <td style="background:${t.tint};border:1px solid ${t.line};border-left:4px solid ${t.fg};border-radius:12px;padding:14px 16px;font:500 14px/1.6 ${FONT};color:${C.text};">
          ${escapeHtml(text)}
        </td>
      </tr>
    </table>`;
}

type EmailLayoutInput = {
  appName: string;
  title: string;
  /** HTML déjà échappé. */
  intro: string;
  bodyHtml: string;
  cta?: { href: string; label: string };
  footerNote?: string;
  /** Pastille au-dessus du titre (par défaut : aucune). */
  tone?: EmailTone;
  /** Aperçu affiché dans la liste de la boîte de réception. */
  preheader?: string;
};

/** Mot « Kuetu Shop » : « Kuetu » en blanc, « Shop » en vert (comme le site). */
function wordmark(appName: string) {
  const at = appName.toLowerCase().lastIndexOf("shop");
  if (at <= 0) {
    return `<span style="color:#FFFFFF;">${escapeHtml(appName)}</span>`;
  }
  return `<span style="color:#FFFFFF;">${escapeHtml(appName.slice(0, at))}</span><span style="color:${C.green};">${escapeHtml(appName.slice(at))}</span>`;
}

function ctaButton(cta: { href: string; label: string }) {
  const href = escapeHtml(cta.href);
  // Bouton « à l'épreuve des messageries » : la cellule porte la couleur.
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 8px;">
      <tr>
        <td align="center" bgcolor="${C.orange}" style="border-radius:14px;background:${C.orange};">
          <a href="${href}" target="_blank" style="display:inline-block;padding:14px 26px;font:800 15px/1.2 ${FONT};color:${C.night};text-decoration:none;border-radius:14px;">${escapeHtml(cta.label)}</a>
        </td>
      </tr>
    </table>
    <div style="font:400 12px/1.5 ${FONT};color:${C.faint};word-break:break-all;">
      Le bouton ne s'ouvre pas ? Copie ce lien : <a href="${href}" style="color:${C.greenDeep};">${href}</a>
    </div>`;
}

export function emailLayoutHtml(input: EmailLayoutInput): string {
  const contact = getEmailContactInfo();
  const site = publicAppUrl();
  const footer =
    input.footerNote ??
    `E-mail automatique envoyé par ${escapeHtml(input.appName)}. Ne réponds pas directement à ce message.`;
  const tone = input.tone ? TONE[input.tone] : null;
  const badge = tone
    ? `<div style="margin:0 0 14px;"><span style="display:inline-block;background:${tone.tint};border:1px solid ${tone.line};color:${tone.fg};border-radius:999px;padding:5px 12px;font:700 12px/1.2 ${FONT};">${escapeHtml(tone.badge)}</span></div>`
    : "";
  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(input.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>`
    : "";
  const link = `color:${C.greenDeep};text-decoration:none;font-weight:600;`;
  const contactLine = [
    contact.email ? `<a href="mailto:${escapeHtml(contact.email)}" style="${link}">${escapeHtml(contact.email)}</a>` : "",
    contact.phone ? `<a href="tel:${escapeHtml(contact.phone)}" style="${link}">${escapeHtml(contact.phone)}</a>` : "",
  ]
    .filter(Boolean)
    .join(`&nbsp;&nbsp;·&nbsp;&nbsp;`);

  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${escapeHtml(input.title)}</title>
  </head>
  <body style="margin:0;padding:0;background:${C.canvas};">
    ${preheader}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas};">
      <tr>
        <td align="center" style="padding:28px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${C.card};border-radius:22px;overflow:hidden;border:1px solid ${C.line};">
            <tr>
              <td style="background:${C.night};padding:18px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td width="48" style="vertical-align:middle;">
                      <img src="${escapeHtml(contact.logoUrl)}" alt="" width="44" height="44" style="display:block;border:0;border-radius:12px;background:#FFFFFF;width:44px;height:44px;" />
                    </td>
                    <td style="vertical-align:middle;padding-left:12px;font:800 22px/1 ${FONT};letter-spacing:-.01em;">
                      ${wordmark(input.appName)}
                    </td>
                    <td align="right" style="vertical-align:middle;font:600 12px/1 ${FONT};color:${C.faint};">
                      Kinshasa
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="height:4px;line-height:4px;font-size:0;background:${C.orange};background-image:linear-gradient(90deg,${C.orange},${C.orangeHot} 55%,${C.green});">&nbsp;</td>
            </tr>
            <tr>
              <td style="padding:30px 28px 8px;">
                ${badge}
                <h1 style="margin:0 0 12px;font:800 24px/1.3 ${FONT};color:${C.ink};">${escapeHtml(input.title)}</h1>
                <p style="margin:0 0 22px;font:400 15px/1.7 ${FONT};color:${C.text};">${input.intro}</p>
                ${input.bodyHtml}
                ${input.cta ? ctaButton(input.cta) : ""}
              </td>
            </tr>
            <tr>
              <td style="padding:22px 28px 26px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${C.line};">
                  <tr>
                    <td style="padding-top:18px;font:400 12px/1.7 ${FONT};color:${C.muted};">
                      <a href="${escapeHtml(site)}" style="${link}">${escapeHtml(contact.name)}</a> · Achète, vends et fais livrer à Kinshasa
                      ${contactLine ? `<br />${contactLine}` : ""}
                      <br /><span style="color:${C.faint};">${footer}</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** Première ligne « Kuetu Shop — … » : déjà dans le titre et l'en-tête. */
function isBrandLine(line: string) {
  return /^\s*(?:k[uw]etu|ship)\s*shop\s*[—–-]/i.test(line);
}

/** Durée de validité d'un code lue dans le texte (« expire dans 10 minutes »). */
function minutesIn(text: string) {
  const match = /(\d{1,3})\s*min/i.exec(text);
  return match ? Number(match[1]) : null;
}

/**
 * Enveloppe un texte simple (même texte que SMS / WhatsApp) dans la mise en
 * page Kuetu Shop. `code` : affiché en grand, et retiré des lignes de texte.
 */
export function wrapTextEmail(input: {
  title: string;
  text: string;
  cta?: { href: string; label: string };
  code?: string;
  tone?: EmailTone;
  preheader?: string;
}): string {
  let lines = input.text.split(/\r?\n/);
  while (lines.length && (!lines[0].trim() || isBrandLine(lines[0]))) lines = lines.slice(1);
  const code = input.code?.trim();
  const minutes = code ? minutesIn(input.text) : null;
  // Le code et sa durée sont dans l'encadré : pas de doublon dans le texte.
  if (code) lines = lines.filter((line) => !line.includes(code) && !(minutes && /expire/i.test(line)));
  const firstIndex = lines.findIndex((line) => line.trim());
  const first = firstIndex >= 0 ? lines[firstIndex] : input.title;
  const rest = (firstIndex >= 0 ? lines.slice(firstIndex + 1) : []).join("\n").trim();
  const bodyHtml =
    (code ? emailCodeBlock(code, minutes) : "") +
    (rest
      ? `<div style="font:400 14px/1.7 ${FONT};color:${C.text};white-space:pre-wrap;">${escapeHtml(rest)}</div>`
      : "");
  return emailLayoutHtml({
    appName: appDisplayName(),
    title: input.title,
    intro: escapeHtml(first),
    bodyHtml,
    cta: input.cta,
    tone: input.tone,
    preheader: input.preheader ?? (code ? `Ton code Kuetu Shop : ${code}` : first),
  });
}
