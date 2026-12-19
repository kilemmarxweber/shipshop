/** Jeton interne d'un téléphone qui vient chercher ses notifications. */
export function isPullToken(token: string) {
  return /^pull:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token);
}
