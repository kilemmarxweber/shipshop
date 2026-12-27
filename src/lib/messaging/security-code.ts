import { hasRealEmail } from "@/lib/email-claim";
import {
  sendDirectEmail,
  sendDirectSms,
  sendDirectWhatsapp,
} from "@/lib/messaging/direct";
import { isTemporaryPhone } from "@/lib/phone";

export type CodeChannel = "whatsapp" | "sms" | "email";

function reason(channel: CodeChannel, cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause);
  return `${channel}: ${message.slice(0, 200)}`;
}

/**
 * Code de sécurité envoyé partout où le compte est joignable, en même temps :
 * WhatsApp s'il a un vrai numéro, et l'e-mail s'il en a un vrai. Le SMS ne part
 * que si ni WhatsApp ni l'e-mail n'ont abouti (numéro sans WhatsApp, pas
 * d'e-mail).
 */
export async function sendSecurityCode(input: {
  phone?: string | null;
  email?: string | null;
  subject: string;
  title: string;
  text: string;
  /** Affiché en grand dans l'e-mail. */
  code?: string;
  /** Bouton de l'e-mail (pas dans WhatsApp ni le SMS). */
  cta?: { href: string; label: string };
}) {
  const phone =
    input.phone?.trim() && !isTemporaryPhone(input.phone)
      ? input.phone.trim()
      : null;
  const email = hasRealEmail(input.email) ? input.email!.trim() : null;
  const sent: CodeChannel[] = [];
  const errors: string[] = [];

  await Promise.all([
    phone
      ? sendDirectWhatsapp(phone, input.text, { essential: true }).then(
          () => void sent.push("whatsapp"),
          (cause) => void errors.push(reason("whatsapp", cause)),
        )
      : null,
    email
      ? sendDirectEmail({
          to: email,
          subject: input.subject,
          title: input.title,
          text: input.text,
          code: input.code,
          cta: input.cta,
          tone: "warning",
          essential: true,
        }).then(
          () => void sent.push("email"),
          (cause) => void errors.push(reason("email", cause)),
        )
      : null,
  ]);

  if (phone && sent.length === 0) {
    try {
      await sendDirectSms(phone, input.text, { essential: true });
      sent.push("sms");
    } catch (cause) {
      errors.push(reason("sms", cause));
    }
  }

  if (errors.length) {
    console.error(`[code] envoi partiel ou échoué — ${errors.join(" | ")}`);
  }
  return { sent, errors };
}
