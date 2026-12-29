"use client";

import { useCodeCountdown, type CodeKey } from "@/lib/code-expiry";

/** « Code valable encore 14:59 », puis « Code expiré ». Rien avant un envoi. */
export function CodeCountdown({
  codeKey,
  valid = "Code valable encore {time}",
  expired = "Code expiré : demande un nouveau code.",
}: {
  codeKey: CodeKey;
  valid?: string;
  expired?: string;
}) {
  const code = useCodeCountdown(codeKey);
  if (!code.active) return null;
  return code.expired ? (
    <p role="alert" className="text-center text-xs font-bold text-destructive">
      {expired}
    </p>
  ) : (
    <p className="text-center text-xs font-semibold tabular-nums text-muted-foreground">
      {valid.replace("{time}", code.time)}
    </p>
  );
}
