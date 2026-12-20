import { z } from "zod";
import { MAX_SIDE_CM, MAX_WEIGHT_GRAMS } from "@/lib/product-measures";

const side = z.number().int().min(1).max(MAX_SIDE_CM).nullable().optional();

/** Absent = inchangé ; null = effacé. */
export const measuresShape = {
  weightGrams: z.number().int().min(1).max(MAX_WEIGHT_GRAMS).nullable().optional(),
  lengthCm: side,
  widthCm: side,
  heightCm: side,
};

export const MEASURES_SELECT = { weightGrams: true, lengthCm: true, widthCm: true, heightCm: true } as const;
