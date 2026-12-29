"use client";

import { useI18n } from "@/components/i18n-provider";
import { Reveal, SuccessBurst } from "@/components/motion/success-burst";
import { QrScanCamera } from "@/components/qr-scan-camera";
import { ShipButton } from "@/components/ship-button";
import { FullScreen } from "@/components/ui/full-screen";
import { mediaUploadToastMessage, uploadCompressedMedia } from "@/lib/compress-media";
import { fetchJson } from "@/lib/fetch-json";
import { Camera, CircleCheck, CircleX, Loader2, PackageCheck, X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

type Parcel = {
  orderId: string;
  reference: string;
  parcelCode: string;
  shopName: string;
  product: { title: string; image: string | null };
  quantity: number;
  items?: { title: string; quantity: number }[];
  destination: string | null;
  buyerFirstName: string | null;
};

type ScanResponse = {
  step?: "verify" | "confirmed";
  parcel?: Parcel;
  error?: string;
  code?: string;
  /** Déjà récupéré, et par ce livreur. */
  byYou?: boolean;
};

type Phase =
  | { kind: "scan" }
  | { kind: "checking" }
  | { kind: "confirm"; scan: string; parcel: Parcel }
  | { kind: "done"; already: boolean; parcel: Parcel | null }
  | { kind: "error"; message: string };

const SCAN: Phase = { kind: "scan" };

/** Codes renvoyés par /api/courier/pickup-scan → phrase pour le livreur. */
const ERROR_TEXT: Record<string, string> = {
  PARCEL_INVALID: "Ce code n’est pas une étiquette colis Kwetu Shop.",
  WRONG_QR: "C’est le QR de remise du client. Scanne l’étiquette du colis.",
  PARCEL_UNKNOWN: "Colis inconnu. Vérifie la référence.",
  NOT_YOUR_PARCEL: "Ce colis n’est pas attribué à ta course.",
  ORDER_CANCELLED: "Commande annulée : ne prends pas ce colis.",
  ALREADY_PICKED_UP: "Ce colis a déjà été récupéré.",
  NOT_READY: "La boutique n’a pas encore indiqué que le colis est prêt.",
  WRONG_STAGE: "Retrait impossible à cette étape de la course.",
  RATE_LIMITED: "Trop de tentatives. Réessaie dans quelques minutes.",
};

const errorText = (data: ScanResponse | null) =>
  ERROR_TEXT[data?.code ?? ""] ?? "Scan impossible. Réessaie.";

/** Retrait déjà enregistré pour ce livreur : succès, pas d'erreur. */
const alreadyMine = (data: ScanResponse | null) =>
  data?.code === "ALREADY_PICKED_UP" && data.byYou === true;

/**
 * Le livreur lit l'étiquette du colis à la boutique, vérifie, puis confirme.
 * Le serveur contrôle tout (jeton, livreur, annulation, colis prêt, double
 * retrait) ; cet écran n'affiche que sa réponse.
 */
export function ParcelScan({
  open,
  onClose,
  position,
  onPickedUp,
}: {
  open: boolean;
  onClose: () => void;
  /** Dernière position GPS récente : elle date le retrait sur place. */
  position: () => { lat?: number; lng?: number };
  onPickedUp: () => void;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>(SCAN);
  const [manual, setManual] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [sending, setSending] = useState(false);
  // La caméra renvoie le même code plusieurs fois par seconde.
  const lock = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const send = (body: object) =>
    fetchJson<ScanResponse>("/api/courier/pickup-scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, ...position() }),
    });

  async function check(raw: string) {
    const scan = raw.trim();
    if (!scan || lock.current) return;
    lock.current = true;
    setPhase({ kind: "checking" });
    const { res, data } = await send({ scan, confirm: false });
    lock.current = false;
    setPhoto(null);
    if (res.ok && data?.parcel) setPhase({ kind: "confirm", scan, parcel: data.parcel });
    else if (alreadyMine(data)) setPhase({ kind: "done", already: true, parcel: null });
    else setPhase({ kind: "error", message: errorText(data) });
  }

  async function confirm(scan: string, parcel: Parcel) {
    if (sending) return;
    setSending(true);
    const { res, data } = await send({ scan, confirm: true, proofUrl: photo });
    setSending(false);
    // Confirmation déjà passée (réseau coupé au retour) : pas de doublon.
    if (res.ok || alreadyMine(data)) {
      setPhase({ kind: "done", already: !res.ok, parcel });
      onPickedUp();
    } else {
      toast.error(errorText(data));
    }
  }

  async function addPhoto(file: File) {
    setPhotoBusy(true);
    try {
      setPhoto((await uploadCompressedMedia(file, "document")).url);
    } catch (error) {
      toast.error(mediaUploadToastMessage(error, t));
    } finally {
      setPhotoBusy(false);
    }
  }

  function again() {
    setManual("");
    setPhoto(null);
    setPhase(SCAN);
  }

  function close() {
    again();
    onClose();
  }

  const scanning = phase.kind === "scan" || phase.kind === "checking";
  return (
    <FullScreen open={open} onClose={close} label="Scanner un colis" className="px-4">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-3.5">
        <div className="flex items-center gap-3">
          <h1 className="min-w-0 flex-1 font-heading text-xl font-extrabold">Scanner un colis</h1>
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            className="grid size-11 cursor-pointer place-items-center rounded-full bg-[rgba(127,127,140,0.14)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>

        {scanning ? (
          <>
            <p className="text-sm leading-5 text-muted-foreground">
              Vise le QR de l’étiquette collée sur le colis, à la boutique.
            </p>
            <div className="relative grid flex-1">
              <QrScanCamera
                paused={phase.kind !== "scan"}
                onScan={(value) => void check(value)}
              />
              {phase.kind === "checking" ? (
                <div
                  role="status"
                  aria-label="Vérification du colis"
                  className="absolute inset-0 grid place-items-center rounded-3xl bg-black/45 text-white"
                >
                  <Loader2 className="size-9 animate-spin" />
                </div>
              ) : null}
            </div>
            <form
              className="flex flex-col gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                if (manual.trim().length >= 8) void check(manual);
              }}
            >
              <label htmlFor="parcel-reference" className="text-[13px] text-muted-foreground">
                Le QR ne passe pas ? Saisis la référence écrite sous le QR
              </label>
              <div className="flex gap-2.5">
                <input
                  id="parcel-reference"
                  value={manual}
                  onChange={(event) => setManual(event.target.value.toUpperCase())}
                  placeholder="SS-XXXX-XXXX"
                  maxLength={14}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-12 min-w-0 flex-1 rounded-[14px] border border-border bg-card px-3.5 text-[17px] font-bold tracking-[0.08em] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <ShipButton
                  type="submit"
                  label="Vérifier"
                  variant="green"
                  className="w-auto"
                  disabled={manual.trim().length < 8}
                  busy={phase.kind === "checking"}
                />
              </div>
            </form>
          </>
        ) : null}

        {phase.kind === "error" ? (
          <div className="my-auto flex flex-col gap-3 rounded-[20px] border border-border bg-card p-[18px]">
            <CircleX aria-hidden className="size-11 self-center text-live" />
            <p role="alert" className="text-center text-lg leading-6 font-extrabold text-balance">
              {phase.message}
            </p>
            <ShipButton label="Scanner un autre code" onClick={again} />
            <ShipButton label="Retour aux courses" variant="ghost" onClick={close} />
          </div>
        ) : null}

        {phase.kind === "confirm" ? (
          <div className="my-auto flex flex-col gap-3 rounded-[20px] border border-border bg-card p-[18px]">
            <p className="flex items-center gap-2 text-lg font-extrabold">
              <CircleCheck aria-hidden className="size-[26px] text-trust" />
              Colis vérifié
            </p>
            <div className="flex items-center gap-3">
              {phase.parcel.product.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={phase.parcel.product.image}
                  alt=""
                  className="size-16 shrink-0 rounded-xl object-cover"
                />
              ) : null}
              <div className="min-w-0">
                <p className="line-clamp-2 font-bold">{phase.parcel.product.title}</p>
                {(phase.parcel.items?.length ?? 0) > 1
                  ? phase.parcel.items!.map((item, index) => (
                      <p key={index}>
                        • {item.quantity} × {item.title}
                      </p>
                    ))
                  : null}
                <p className="text-sm text-muted-foreground">
                  Quantité : {phase.parcel.quantity}
                </p>
              </div>
            </div>
            <dl className="flex flex-col gap-1.5 text-sm">
              {[
                ["Commande", `#${phase.parcel.reference} · ${phase.parcel.parcelCode}`],
                ["Boutique", phase.parcel.shopName],
                ["Destination", phase.parcel.destination],
                ["Client", phase.parcel.buyerFirstName],
              ].map(([label, value]) =>
                value ? (
                  <div key={label} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-right font-semibold">{value}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void addPhoto(file);
              }}
            />
            <button
              type="button"
              disabled={photoBusy || sending}
              onClick={() => fileRef.current?.click()}
              className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-[14px] border border-dashed border-border px-3 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
            >
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="" className="size-10 rounded-lg object-cover" />
              ) : (
                <Camera aria-hidden className="size-[22px]" />
              )}
              <span className="flex-1">
                {photo ? "Photo ajoutée · reprendre" : "Photo du colis (facultatif)"}
              </span>
              {photoBusy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            </button>
            <ShipButton
              label="Confirmer la récupération"
              variant="green"
              icon={PackageCheck}
              busy={sending}
              disabled={photoBusy}
              onClick={() => void confirm(phase.scan, phase.parcel)}
            />
            <ShipButton
              label="Scanner un autre code"
              variant="ghost"
              disabled={sending}
              onClick={again}
            />
          </div>
        ) : null}

        {phase.kind === "done" ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-center">
              <SuccessBurst />
              <Reveal delay={300}>
                <p role="status" className="font-heading text-[26px] font-extrabold">
                  Colis récupéré
                </p>
              </Reveal>
              <Reveal delay={600} className="max-w-[360px]">
                {phase.parcel ? (
                  <p className="font-semibold">{phase.parcel.product.title}</p>
                ) : null}
                <p className="mt-1 text-sm leading-5 text-muted-foreground">
                  {phase.already
                    ? "Ce retrait était déjà enregistré pour ta course."
                    : "Le client et la boutique sont prévenus. Démarre le trajet quand tu pars."}
                </p>
              </Reveal>
            </div>
            <Reveal delay={900} className="flex flex-col gap-2.5">
              <ShipButton label="Retour aux courses" onClick={close} />
              <ShipButton label="Scanner un autre colis" variant="ghost" onClick={again} />
            </Reveal>
          </>
        ) : null}
      </div>
    </FullScreen>
  );
}
