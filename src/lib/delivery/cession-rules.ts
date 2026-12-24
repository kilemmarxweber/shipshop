/** Délais de la cession de course ; réglables sans redéployer le code. */
const minutes = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** Sans collecte après ce délai depuis l'affectation, la course peut être cédée. */
export const cessionDelayMs = () => minutes(process.env.DELIVERY_CESSION_MINUTES, 60) * 60_000;

/** Temps laissé au livreur sollicité avant de passer au suivant. */
export const offerTtlMs = () => minutes(process.env.DELIVERY_OFFER_MINUTES, 10) * 60_000;

export function isCessionDue(assignedAt: Date, now = new Date()) {
  return now.getTime() - assignedAt.getTime() >= cessionDelayMs();
}
