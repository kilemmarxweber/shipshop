/** Briques de « Publier un article », au même dessin que dans l'app (`SellKit`). */
import { Check, Images, Rocket, Tags } from "lucide-react";

import { cn } from "@/lib/utils";

const STEPS = [
  { label: "Photos", text: "Photos et vidéos", Icon: Images },
  { label: "Prix", text: "Titre et catégorie", Icon: Tags },
  { label: "Publier", text: "Aperçu et envoi", Icon: Rocket },
] as const;

export const SELL_CARD = "space-y-2.5 rounded-[22px] border border-border bg-card p-3.5";

export const SELL_CTA =
  "flex h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FF6A1F] to-[#E64A12] text-base font-extrabold text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-45";

/** Carte des 3 étapes. Une étape déjà faite se rouvre en la touchant. */
export function SellSteps({
  step,
  disabled,
  onStep,
}: {
  step: 1 | 2 | 3;
  disabled?: boolean;
  onStep?: (step: number) => void;
}) {
  return (
    <ol className="flex gap-2 rounded-[20px] border border-border bg-card p-3">
      {STEPS.map(({ label, text, Icon }, index) => {
        const n = index + 1;
        const current = n === step;
        const done = n < step;
        return (
          <li key={label} className="min-w-0 flex-1">
            <button
              type="button"
              disabled={!done || disabled}
              onClick={() => onStep?.(n)}
              aria-current={current ? "step" : undefined}
              aria-label={`Étape ${n} : ${label}`}
              className="flex w-full cursor-pointer flex-col items-center gap-0.5 text-center disabled:cursor-default"
            >
              <span
                className={cn(
                  "relative mb-0.5 grid size-10 place-items-center rounded-full",
                  current ? "bg-[#FF5A1F] text-white" : "bg-[#FF5A1F]/15 text-[#FF5A1F]",
                )}
              >
                <Icon className="size-[18px]" aria-hidden />
                <span
                  className={cn(
                    "absolute -top-1 -right-1 grid size-[17px] place-items-center rounded-full border-[1.5px] border-card text-[9px] font-black",
                    done ? "bg-[#00D6A5] text-[#04281c]" : "bg-[#FF5A1F] text-white",
                  )}
                >
                  {done ? <Check className="size-2.5" strokeWidth={4} aria-hidden /> : n}
                </span>
              </span>
              <span
                className={cn(
                  "text-[12.5px] font-extrabold",
                  !current && !done && "text-muted-foreground",
                )}
              >
                {label}
              </span>
              <span className="text-[11px] leading-[14px] text-muted-foreground">{text}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
