/** Erreur métier de la gestion des utilisateurs, traduite en réponse HTTP par `peopleRoute`. */
export class PeopleError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}
