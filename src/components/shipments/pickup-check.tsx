"use client";

import { QrCode } from "lucide-react";
import { useRef, useState } from "react";
import { QrScanCamera } from "@/components/qr-scan-camera";
import { ShipButton } from "@/components/ship-button";
import { Input } from "@/components/ui/input";
import type { ShipmentDetail } from "@/lib/shipments/client";

/** Partenaire au point de retrait : le code du client, avant de lui donner le colis. */
export function PickupCheck({
  shipment,
  busy,
  run,
}: {
  shipment: ShipmentDetail;
  busy: boolean;
  run: (body: object, done: string) => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  /** La caméra relit le même QR en continu : un seul envoi par ouverture. */
  const sent = useRef(false);
  const check = (proof: { code: string } | { qrPayload: string }) =>
    run({ action: "check_code", ...proof }, "Code vérifié : vous pouvez remettre le colis");

  if (shipment.codeChecked) {
    return (
      <p className="rounded-xl border border-trust/40 bg-trust/10 px-3 py-2 text-sm">
        Code vérifié. Remettez le colis : le client confirme ensuite la réception sur son téléphone.
      </p>
    );
  }

  return (
    <section aria-label="Remise au client" className="space-y-2">
      <h3 className="text-sm font-bold">Remise au client</h3>
      {shipment.issue ? (
        <div className="space-y-1 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="break-words">Le client signale un problème. {shipment.issue.note}</p>
          <p>Gardez le colis. Vérifiez de nouveau son code seulement s’il accepte de l’emporter.</p>
          {shipment.role === "PARTNER" ? (
            <p>Colis perdu ou abîmé chez vous ? Déclarez-le dans votre espace partenaire, « Colis perdus ou abîmés » : vous payez l’article, pas le transport, et refaites la course sans frais.</p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm leading-relaxed">
          Avant de donner le colis, vérifiez le code que le client affiche dans sa commande. L’étiquette collée sur le
          colis (SS-…) ne suffit pas.
        </p>
      )}

      {scanning ? (
        <>
          <QrScanCamera
            className="min-h-[260px]"
            onScan={(value) => {
              if (sent.current) return;
              sent.current = true;
              setScanning(false);
              check({ qrPayload: value });
            }}
          />
          <ShipButton label="Fermer la caméra" variant="ghost" onClick={() => setScanning(false)} />
        </>
      ) : (
        <ShipButton
          label="Scanner le code du client"
          icon={QrCode}
          variant="green"
          busy={busy}
          onClick={() => {
            sent.current = false;
            setScanning(true);
          }}
        />
      )}

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim()) check({ code });
        }}
      >
        <label className="block text-xs font-bold text-muted-foreground">
          Ou saisissez le code écrit sous son QR
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="CS-AB12CD"
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={60}
            className="mt-1"
          />
        </label>
        <ShipButton type="submit" label="Vérifier le code" variant="ghost" disabled={!code.trim() || busy} />
      </form>
      <p className="text-xs text-muted-foreground">Un seul code vaut pour tout le colis.</p>
    </section>
  );
}
