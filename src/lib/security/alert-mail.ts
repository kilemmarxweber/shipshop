import {
  appDisplayName,
  emailInfoCard,
  emailLayoutHtml,
  emailNotice,
  escapeHtml,
  publicAppUrl,
} from "@/lib/email/email-layout";
import { deliverMail, isSmtpConfigured } from "@/lib/email/smtp";
import type {
    SecurityEventInput,
    SecuritySeverity,
} from "@/lib/security/security-events";

/** Destinataire d’urgence (typo .ocm → .com). Surcharge : SECURITY_ALERT_EMAIL. */
export const DEFAULT_SECURITY_ALERT_EMAIL = "kilem@klambocore.com";

const ALERT_DEDUPE_MS = 30 * 60_000;
const lastAlertAt = new Map<string, number>();

const MAIL_SEVERITIES = new Set<SecuritySeverity>(["high", "critical"]);

export function securityAlertRecipient() {
  const fromEnv = process.env.SECURITY_ALERT_EMAIL?.trim();
  if (fromEnv && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEnv)) return fromEnv;
  return DEFAULT_SECURITY_ALERT_EMAIL;
}

function dedupeKey(input: SecurityEventInput) {
  const subject =
    input.userId?.slice(0, 32) ||
    input.sessionId?.slice(0, 32) ||
    input.ipHash?.slice(0, 32) ||
    "unknown";
  return `${input.type}:${subject}`;
}

function shouldMail(severity: SecuritySeverity) {
  return MAIL_SEVERITIES.has(severity);
}

function canSendNow(key: string) {
  const now = Date.now();
  const prev = lastAlertAt.get(key) ?? 0;
  if (now - prev < ALERT_DEDUPE_MS) return false;
  lastAlertAt.set(key, now);
  // Évite une Map infinie sur process long-lived.
  if (lastAlertAt.size > 500) {
    for (const [k, t] of lastAlertAt) {
      if (now - t > ALERT_DEDUPE_MS) lastAlertAt.delete(k);
    }
  }
  return true;
}

/**
 * Mail d’urgence ops via SMTP shop.
 * Best-effort, dédupliqué 30 min par type+sujet — ne bloque jamais la requête.
 */
export function notifySecurityAlert(input: SecurityEventInput) {
  if (!shouldMail(input.severity)) return;
  if (!isSmtpConfigured()) {
    console.warn("[security-alert] SMTP non configuré — alerte non envoyée", {
      type: input.type,
      severity: input.severity,
    });
    return;
  }

  const key = dedupeKey(input);
  if (!canSendNow(key)) return;

  const to = securityAlertRecipient();
  const when = new Date().toISOString();
  const detail =
    input.detail && typeof input.detail === "object"
      ? JSON.stringify(input.detail).slice(0, 800)
      : "";

  const subject = `[Kuetu Shop URGENCE] ${input.severity.toUpperCase()} — ${input.type}`;
  const text = [
    "Alerte sécurité Kuetu Shop (anti-scraping / anti-bot)",
    "",
    `Type      : ${input.type}`,
    `Sévérité  : ${input.severity}`,
    `Quand     : ${when}`,
    `Endpoint  : ${input.method ?? "—"} ${input.endpoint ?? "—"}`,
    `UserId    : ${input.userId ?? "anon"}`,
    `SessionId : ${input.sessionId ?? "—"}`,
    `IP hash   : ${input.ipHash ?? "—"}`,
    detail ? `Détail    : ${detail}` : "",
    "",
    "Action : ouvrir /shops/admin/security",
    "Aucun mot de passe / jeton n’est inclus dans cet e-mail.",
  ]
    .filter(Boolean)
    .join("\n");

  const mono = (value: string) =>
    `<span style="font-family:Consolas,Menlo,monospace;font-size:13px;word-break:break-all;">${escapeHtml(value)}</span>`;
  const html = emailLayoutHtml({
    appName: appDisplayName(),
    title: `Alerte ${input.severity === "critical" ? "critique" : "haute"} : ${input.type}`,
    intro: "Alerte sécurité Kuetu Shop (anti-scraping / anti-bot). À vérifier dans le centre de sécurité.",
    tone: "danger",
    preheader: `${input.severity.toUpperCase()} — ${input.type}`,
    bodyHtml:
      emailInfoCard([
        { label: "Type", valueHtml: mono(input.type) },
        { label: "Sévérité", valueHtml: escapeHtml(input.severity) },
        { label: "Quand", valueHtml: escapeHtml(when) },
        { label: "Endpoint", valueHtml: mono(`${input.method ?? "—"} ${input.endpoint ?? "—"}`) },
        { label: "UserId", valueHtml: mono(input.userId ?? "anon") },
        { label: "SessionId", valueHtml: mono(input.sessionId ?? "—") },
        { label: "IP hash", valueHtml: mono(input.ipHash ?? "—") },
        ...(detail ? [{ label: "Détail", valueHtml: mono(detail) }] : []),
      ]) + emailNotice("Aucun mot de passe ni jeton n'est inclus dans cet e-mail.", "warning"),
    cta: { href: `${publicAppUrl()}/shops/admin/security`, label: "Ouvrir le centre de sécurité" },
  });

  void deliverMail({ to, subject, text, html })
    .then(() => {
      console.info("[security-alert] mailed", { to, type: input.type });
    })
    .catch((error) => {
      console.error("[security-alert] mail failed", {
        type: input.type,
        error: error instanceof Error ? error.message : "unknown",
      });
    });
}
