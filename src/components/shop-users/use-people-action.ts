"use client";

import { useState } from "react";
import { toast } from "sonner";

/** Lance une action (une seule à la fois) et dit si elle a réussi. */
export function usePeopleAction() {
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<string>, onError?: (error: unknown) => boolean) {
    if (busy) return false;
    setBusy(true);
    try {
      toast.success(await action());
      return true;
    } catch (error) {
      if (!onError?.(error)) {
        toast.error(error instanceof Error ? error.message : "Action impossible");
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, act };
}
