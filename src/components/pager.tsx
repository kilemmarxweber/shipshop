import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/** « Précédent · Page 2 sur 7 · Suivant ». Rien s'il n'y a qu'une page. */
export function Pager({
  page,
  pages,
  busy,
  onPage,
}: {
  page: number;
  pages: number;
  busy?: boolean;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-2">
      <Button type="button" variant="outline" className="h-10 gap-1" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft className="size-4" aria-hidden /> Précédent
      </Button>
      <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
        Page {page} sur {pages}
      </span>
      <Button type="button" variant="outline" className="h-10 gap-1" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>
        Suivant <ChevronRight className="size-4" aria-hidden />
      </Button>
    </nav>
  );
}
