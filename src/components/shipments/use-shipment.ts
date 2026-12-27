"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { fetchJson } from "@/lib/fetch-json";
import { shipmentAction, type ShipmentDetail } from "@/lib/shipments/client";
import type { PinContext } from "@/lib/wallet-pin/prompt";

/** Charge une expédition et exécute ses actions ; l'écran garde la dernière réponse du serveur. */
export function useShipment(id: string, onChanged?: () => void) {
  const [shipment, setShipment] = useState<ShipmentDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { res, data } = await fetchJson<{ shipment?: ShipmentDetail; error?: string }>(`/api/shipments/${id}`, {
        cache: "no-store",
      });
      if (res.ok && data?.shipment) {
        setShipment(data.shipment);
        setFailed(null);
      } else setFailed(data?.error ?? "Expédition impossible à charger");
    } catch {
      setFailed("Pas de connexion. Réessaie dans un instant.");
    }
  }, [id]);

  useEffect(() => {
    const start = () => void load();
    start();
  }, [load]);

  async function run(body: object, done: string, pin?: PinContext) {
    setBusy(true);
    setError(null);
    const answer = await shipmentAction(id, body, pin);
    setBusy(false);
    if (!answer.shipment) {
      setError(answer.error);
      void load();
      onChanged?.();
      return false;
    }
    setShipment(answer.shipment);
    toast.success(done);
    onChanged?.();
    return true;
  }

  return { shipment, failed, busy, error, setError, load, run };
}
