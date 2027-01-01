/** Dates d'un événement, en clair (heure de l'appareil). Mêmes libellés que l'application. */
export const eventTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** « Samedi 2 janvier 2027 ». */
export function eventDay(iso: string) {
  const day = new Date(iso).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return day.charAt(0).toUpperCase() + day.slice(1);
}

/** « Aujourd’hui à 20:00 », « Demain à 20:00 », « sam. 9 janv. à 20:00 ». */
export function eventWhen(iso: string, now = new Date()) {
  const date = new Date(iso);
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(date) - midnight(now)) / 86_400_000);
  const day =
    days === 0
      ? "Aujourd’hui"
      : days === 1
        ? "Demain"
        : date.toLocaleDateString("fr-FR", {
            weekday: "short",
            day: "numeric",
            month: "short",
            ...(date.getFullYear() === now.getFullYear() ? null : { year: "numeric" as const }),
          });
  return `${day} à ${eventTime(iso)}`;
}
