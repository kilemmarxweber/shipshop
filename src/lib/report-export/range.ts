import type { reportRange } from "@/lib/reports";

/** La période d'un rapport, telle que l'écran la calcule (`reportRange`). */
export type ExportRange = Pick<ReturnType<typeof reportRange>, "label" | "from" | "to" | "created">;
