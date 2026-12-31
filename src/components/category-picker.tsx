"use client";

/** Choix de la catégorie, rangé par famille : Mode, Beauté, le reste. */
import {
  BookOpen,
  Bubbles,
  Car,
  Cpu,
  Droplets,
  Dumbbell,
  Footprints,
  Gamepad2,
  HeartPulse,
  Home,
  Scissors,
  Shirt,
  ShoppingBag,
  Sparkles,
  SprayCan,
  Utensils,
  type LucideIcon,
} from "lucide-react";

import { useI18n, type MessagePath } from "@/components/i18n-provider";
import { CATEGORIES, CATEGORY_GROUPS } from "@/lib/categories";
import { cn } from "@/lib/utils";

const ICON: Record<string, LucideIcon> = {
  Tech: Cpu,
  Vêtements: Shirt,
  Chaussures: Footprints,
  "Sacs & bijoux": ShoppingBag,
  Aliment: Utensils,
  Maison: Home,
  Gaming: Gamepad2,
  Beauté: Sparkles,
  Parfum: SprayCan,
  Savon: Bubbles,
  Lotion: Droplets,
  Santé: HeartPulse,
  Coiffure: Scissors,
  Auto: Car,
  Livres: BookOpen,
  Sport: Dumbbell,
};

export function CategoryPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (category: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2.5">
      {CATEGORY_GROUPS.map((group) => (
        <div key={group.title} className="space-y-1.5">
          <p className="text-xs font-bold text-muted-foreground">{group.title}</p>
          <div className="flex flex-wrap gap-2">
            {group.items.map((id) => {
              const Icon = ICON[id] ?? Sparkles;
              const on = value === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange(id)}
                  className={cn(
                    "flex min-h-[38px] cursor-pointer items-center gap-[7px] rounded-full border pr-3 pl-[7px] text-[12.5px] font-bold transition",
                    on
                      ? "border-[#FF5A1F] bg-[#FF5A1F]/15 font-black"
                      : "border-border bg-muted hover:border-[#FF5A1F]/50",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-6 place-items-center rounded-full text-white",
                      CATEGORIES.find((c) => c.id === id)?.fill,
                    )}
                  >
                    <Icon className="size-3" aria-hidden />
                  </span>
                  {t(`categories.${id}` as MessagePath)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
