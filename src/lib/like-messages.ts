/**
 * Un like n'est pas un message. Les anciens « messages de like » restent en
 * base mais ne sont plus affichés ni comptés ; les nouveaux likes vont dans le
 * centre d'activité.
 */
export const LIKE_KIND_PREFIX = "product_like:";

/** Filtre Prisma : les messages écrits par quelqu'un (`kind` est souvent nul). */
export const NOT_A_LIKE = {
  OR: [{ kind: null }, { NOT: { kind: { startsWith: LIKE_KIND_PREFIX } } }],
};

/** Conversations à montrer : vides, ou avec au moins un vrai message. */
export const HAS_REAL_MESSAGE = {
  OR: [{ messages: { none: {} } }, { messages: { some: NOT_A_LIKE } }],
};
