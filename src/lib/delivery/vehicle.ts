/** Véhicule et charge d'un livreur : une course trop lourde ne lui est pas proposée. */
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
