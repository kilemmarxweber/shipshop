/** Véhicules et charge d'un livreur : une course trop lourde ne lui est pas proposée. */
export const VEHICLE_TYPES = ["PIETON", "VELO", "MOTO", "VOITURE", "CAMIONNETTE", "CAMION"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_LABEL: Record<VehicleType, string> = {
  PIETON: "À pied",
  VELO: "Vélo",
  MOTO: "Moto",
  VOITURE: "Voiture",
  CAMIONNETTE: "Camionnette",
  CAMION: "Camion",
};

export const MAX_WEIGHT_GRAMS = 40_000_000;

/** « Moto, Voiture » ; null s'il n'y en a aucun. */
export function vehicleText(types: readonly string[], separator = ", ") {
  return (
    types
      .map((type) => VEHICLE_LABEL[type as VehicleType])
      .filter(Boolean)
      .join(separator) || null
  );
}

/**
 * Colonnes à écrire. `vehicleTypes` : un ou plusieurs moyens, le principal
 * d'abord. Une ancienne version n'envoie que `vehicleType`, à chaque
 * enregistrement : la liste ne change que si ce moyen principal change.
 */
export function vehicleData(
  input: { vehicleTypes?: VehicleType[]; vehicleType?: VehicleType | null },
  before?: { vehicleType: string | null },
) {
  if (input.vehicleTypes) {
    const vehicleTypes = [...new Set(input.vehicleTypes)];
    return { vehicleTypes, vehicleType: vehicleTypes[0] ?? null };
  }
  const { vehicleType } = input;
  if (vehicleType === undefined || vehicleType === (before?.vehicleType ?? null)) return {};
  return { vehicleType, vehicleTypes: vehicleType ? [vehicleType] : [] };
}
