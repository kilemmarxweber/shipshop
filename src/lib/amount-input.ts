/** Montant en cents → texte de champ de saisie (« 12.50 »). */
export function centsToUsd(cents: number) {
  return (cents / 100).toFixed(2);
}

/** Texte saisi (« 12,5 » ou « 12.50 ») → cents ; 0 si invalide. */
export function usdToCents(value: string) {
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
