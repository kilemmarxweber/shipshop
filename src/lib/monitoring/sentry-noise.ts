/** Erreurs client / échantillons Sentry à ne pas remonter. */

const NOISE_MESSAGE =
  /has no method ['"]updateFrom['"]|Failed to get session|NetworkError when attempting to fetch|Failed to fetch|Load failed|AbortError|\baborted\b|fetch aborted|The operation was aborted|The user aborted a request|ChunkLoadError|Loading chunk [\d]+ failed|ResizeObserver loop/i;

export function isSentryNoiseMessage(message: string | undefined | null) {
  if (!message) return false;
  return NOISE_MESSAGE.test(message);
}

type ExceptionLike = {
  type?: string;
  value?: string;
};

type EventLike = {
  message?: string;
  exception?: { values?: ExceptionLike[] };
};

/** true → dropper l’événement (beforeSend return null). */
export function shouldDropSentryEvent(event: EventLike): boolean {
  if (isSentryNoiseMessage(event.message)) return true;
  const values = event.exception?.values;
  if (!values?.length) return false;
  for (const ex of values) {
    const joined = `${ex.type ?? ""} ${ex.value ?? ""}`;
    if (isSentryNoiseMessage(joined)) return true;
    if (ex.type === "AbortError") return true;
  }
  return false;
}
