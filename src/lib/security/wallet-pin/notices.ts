import { createAppNotice } from "@/lib/app-notice";
import { runInBackground } from "@/lib/background";
import { sendSecurityCode } from "@/lib/messaging/security-code";
import { prisma } from "@/lib/prisma";
import { logSecurityEvent, type SecuritySeverity } from "@/lib/security/security-events";

/**
 * Historique et alerte d'un changement de sécurité du portefeuille.
 * `message` : aussi par WhatsApp / e-mail, pour ce qui ne doit pas passer inaperçu.
 */
export function walletSecurityNotice(input: {
  userId: string;
  event: string;
  severity?: SecuritySeverity;
  title: string;
  body: string;
  message?: boolean;
  /** Bouton de l'e-mail. */
  link?: { href: string; label: string };
  /** `false` quand l'appelant a déjà tracé l'événement avec son détail. */
  log?: boolean;
}) {
  const { userId, title, body } = input;
  if (input.log !== false) logSecurityEvent({ type: input.event, severity: input.severity ?? "low", userId });
  runInBackground("alerte portefeuille", async () => {
    await createAppNotice({ userId, title, body, href: "/wallet" });
    if (!input.message) return;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, phone: true },
    });
    if (!user) return;
    await sendSecurityCode({
      phone: user.phone,
      email: user.email,
      subject: `Kwetu Shop — ${title}`,
      title,
      text: `Bonjour ${user.name},\n${body}`,
      cta: input.link,
    });
  });
}
