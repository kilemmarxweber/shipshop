import { after } from "next/server";

/**
 * Lance un travail lent (e-mail, WhatsApp, SMS…) après l'envoi de la réponse :
 * la requête rend la main tout de suite, l'envoi continue sur le serveur.
 * Hors requête (script, tâche planifiée), `after` n'existe pas : on lance
 * simplement le travail sans l'attendre.
 */
export function runInBackground(label: string, work: () => Promise<unknown>) {
  const run = async () => {
    try {
      await work();
    } catch (error) {
      console.error(
        `[arrière-plan] ${label} :`,
        error instanceof Error ? error.message : error,
      );
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}
