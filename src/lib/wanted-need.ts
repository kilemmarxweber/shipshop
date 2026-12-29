/**
 * Règles d'un « article recherché » (sans base) : quand deux demandes parlent
 * du même article, et comment les articles sont classés.
 */

/** Un doublement des demandes vaut autant que ce nombre de secondes de fraîcheur. */
export const NEED_FRESHNESS_S = 3 * 24 * 60 * 60;
/** L'intérêt (« Moi aussi ») pèse moins qu'une demande publiée. */
export const NEED_INTEREST_WEIGHT = 0.5;

/**
 * Clé de comparaison d'un titre ou d'une ville : sans majuscules, accents,
 * espaces ni tirets. Le « + » reste : un S20+ n'est pas un S20.
 */
export function needKey(text: string) {
  const plain = text
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  return plain.replace(/[^\p{L}\p{N}+]+/gu, "") || plain.trim();
}

/**
 * Score d'un article : la demande d'abord, puis la date de la dernière demande,
 * puis l'intérêt. La date entre dans le score au lieu d'être soustraite : rien
 * à recalculer quand le temps passe, un vieil article descend tout seul.
 * Même formule en SQL dans `refreshNeeds` (wanted-need.server.ts).
 */
export function needScore(input: {
  buyers: number;
  interested: number;
  lastRequestAt: Date;
}) {
  if (input.buyers < 1) return 0;
  return (
    Math.log2(input.buyers) +
    NEED_INTEREST_WEIGHT * Math.log2(1 + input.interested) +
    input.lastRequestAt.getTime() / 1000 / NEED_FRESHNESS_S
  );
}

export function encodeNeedCursor(score: number, id: string) {
  return Buffer.from(`${score}|${id}`, "utf8").toString("base64url");
}

export function decodeNeedCursor(raw: string | null) {
  if (!raw) return null;
  const [score, id, rest] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const value = Number(score);
  if (!score || !id || rest !== undefined || !Number.isFinite(value)) return null;
  return { score: value, id };
}
