/**
 * Article déjà remis, rendu par le client : il signale (motif, photos), la
 * boutique ou Kuetu Shop autorise le retour, puis la boutique confirme qu'elle a
 * l'article en main. Elle peut ensuite proposer de le livrer à nouveau
 * (shipments/issue-run.ts). Chaque étape est une ligne de l'historique de la
 * commande.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";

export type IssueReturn = "NONE" | "AUTHORIZED" | "RECEIVED";

export type IssueFile = {
  /** Photos jointes par le client. */
  photos: string[];
  returnState: IssueReturn;
  /** La boutique propose de livrer l'article à nouveau : le client paie la course. */
  redeliver: boolean;
};

const OPENED = "issue_opened";
const AUTHORIZED = "issue_return_authorized";
const RECEIVED = "issue_return_received";
const RUN_ASKED = "issue_run_asked";
const RUN_SENT = "issue_run_sent";

export const issueOpenedMeta = (issueId: string, photos: string[]) => ({ action: OPENED, issueId, photos });
export const issueReturnMeta = (issueId: string, state: "AUTHORIZED" | "RECEIVED") => ({
  action: state === "AUTHORIZED" ? AUTHORIZED : RECEIVED,
  issueId,
});

/** Course d'un signalement : proposée, payée, article pris, livré à nouveau, annulée. */
export const issueRunMeta = (issueId: string, step: "asked" | "paid" | "picked" | "sent" | "cancelled") => ({
  action: `issue_run_${step}`,
  issueId,
});

/** État d'un dossier, lu dans ses événements (du plus ancien au plus récent). */
export function readIssueFile(issueId: string, metas: unknown[]): IssueFile {
  const file: IssueFile = { photos: [], returnState: "NONE", redeliver: false };
  for (const meta of metas) {
    const row = (meta ?? {}) as { action?: unknown; issueId?: unknown; photos?: unknown };
    if (row.issueId !== issueId) continue;
    if (row.action === OPENED && Array.isArray(row.photos)) {
      file.photos = row.photos.filter((url): url is string => typeof url === "string");
    } else if (row.action === AUTHORIZED && file.returnState === "NONE") {
      file.returnState = "AUTHORIZED";
      file.redeliver = false;
    } else if (row.action === RECEIVED) {
      file.returnState = "RECEIVED";
    } else if (row.action === RUN_ASKED) {
      file.redeliver = true;
    } else if (row.action === RUN_SENT) {
      // De nouveau chez le client : un autre retour reste possible.
      file.returnState = "NONE";
      file.redeliver = false;
    }
  }
  return file;
}

/** Photos et état du retour de plusieurs signalements, en une lecture. */
export async function issueFiles(
  issues: { id: string; orderId: string }[],
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<Map<string, IssueFile>> {
  if (!issues.length) return new Map();
  const events = await withDbRetry(() =>
    db.deliveryEvent.findMany({
      where: {
        orderId: { in: [...new Set(issues.map((issue) => issue.orderId))] },
        OR: [OPENED, AUTHORIZED, RECEIVED, RUN_ASKED, RUN_SENT].map((action) => ({ meta: { path: ["action"], equals: action } })),
      },
      orderBy: { createdAt: "asc" },
      select: { meta: true },
    }),
  );
  const metas = events.map((event) => event.meta);
  return new Map(issues.map((issue) => [issue.id, readIssueFile(issue.id, metas)]));
}
