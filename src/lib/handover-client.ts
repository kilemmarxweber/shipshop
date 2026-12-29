import { friendlyError } from "@/lib/errors";
import { fetchJson } from "@/lib/fetch-json";
import { parseHandoverQrPayload } from "@/lib/handover";

/*
 * Remise d'une commande par la boutique : QR du client (caméra) ou code saisi.
 * Le serveur vérifie tout (droits, boutique, commande ouverte) ; ici on
 * reconnaît le format et on traduit sa réponse. Mêmes règles que l'app.
 */

/** Ce qui est envoyé au serveur pour prouver la remise. */
export type HandoverProof = {
  code: string;
  qrPayload?: string;
  orderId?: string;
  /** Trace dans l'historique de la commande. */
  note?: string;
};

export type HandoverItem = { id: string; title: string; images: string[] };

export type HandoverResult =
  /** Le QR couvre plusieurs articles : rien n'est encore remis. */
  | { kind: "pick"; shopName: string | null; items: HandoverItem[] }
  /** Article remis à l'instant ; `remaining` autres attendent encore. */
  | {
      kind: "done";
      orderId: string;
      title: string;
      buyerName: string | null;
      remaining: number;
    }
  /** Rien de nouveau à remettre (déjà scanné, déjà terminé). */
  | { kind: "notice"; title: string; text: string; orderId?: string }
  | { kind: "error"; message: string };

type HandoverResponse = {
  error?: string;
  alreadyRedeemed?: boolean;
  remaining?: number;
  needsItem?: boolean;
  shopName?: string;
  items?: HandoverItem[];
  order?: {
    id: string;
    product?: { title?: string } | null;
    buyer?: { name?: string | null } | null;
  };
};

const PARCEL_LABEL = "SHIPSHOP-PARCEL:";

/** « cs-ab1 2cd » et « AB12CD » désignent le même code « CS-AB12CD ». */
function plainCode(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^CS/, "");
}

/**
 * Lit un QR ou un code saisi. Renvoie une phrase si ce n'est pas un code de
 * remise : mieux vaut expliquer quel QR montrer que « non reconnu ».
 */
export function readHandoverProof(
  input: string,
  from: "camera" | "typed",
): HandoverProof | { error: string } {
  const raw = input.trim();
  const scanned = parseHandoverQrPayload(raw);
  if (scanned) return { code: scanned.c, qrPayload: raw };
  if (raw.toUpperCase().startsWith(PARCEL_LABEL)) {
    return {
      error:
        "C’est l’étiquette du colis : le livreur la scanne au retrait. Scanne plutôt le QR affiché sur le téléphone du client.",
    };
  }
  if (from === "camera") {
    return {
      error:
        "Ce QR n’est pas un code de remise. Demande au client d’ouvrir sa commande dans Kwetu Shop et de montrer son « Code de remise ».",
    };
  }
  // Seul l'acheteur voit les codes : le serveur vérifie le code saisi.
  // 6 caractères : code du QR boutique ; 10 : code d'un article.
  const length = plainCode(raw).length;
  if (length === 6 || length === 10) return { code: raw.toUpperCase() };
  return {
    error: "Code incomplet. Vérifie le code affiché chez le client, ou scanne son QR.",
  };
}

/**
 * Article choisi dans un QR qui en couvre plusieurs. On envoie le code et la
 * commande, pas le QR : avec le QR, si cet article vient d'être remis par un
 * collègue, le serveur validerait à sa place le dernier article restant.
 */
export function pickedProof(proof: HandoverProof, orderId: string): HandoverProof {
  return {
    code: proof.code,
    orderId,
    ...(proof.qrPayload
      ? { note: "QR article — remis, en attente confirmation client" }
      : {}),
  };
}

function errorMessage(error: string | undefined) {
  const text = friendlyError(error ?? "La remise n’a pas pu être validée.");
  // Le serveur ajoute le statut interne : « Commande déjà clôturée (CANCELLED) ».
  return /clôturée/.test(text)
    ? "Cette commande est déjà terminée ou annulée."
    : text;
}

export async function sendHandover(proof: HandoverProof): Promise<HandoverResult> {
  const { res, data } = await fetchJson<HandoverResponse>(
    "/api/orders/confirm-handover",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proof),
    },
  );
  if (data?.alreadyRedeemed) {
    return {
      kind: "notice",
      title: "Déjà livré",
      text: "Le client a déjà confirmé la réception de cet article.",
    };
  }
  if (!res.ok || !data) {
    return { kind: "error", message: errorMessage(data?.error) };
  }
  if (data.needsItem) {
    return { kind: "pick", shopName: data.shopName ?? null, items: data.items ?? [] };
  }
  if (!data.order) {
    return {
      kind: "notice",
      title: "Rien à remettre",
      text: "Tous les articles de ce QR sont déjà remis ou annulés.",
    };
  }
  const title = data.order.product?.title ?? "Article";
  if (data.remaining === undefined) {
    return {
      kind: "notice",
      title: "Déjà remis",
      text: `« ${title} » est déjà scanné. Il reste au client à confirmer la réception.`,
      orderId: data.order.id,
    };
  }
  return {
    kind: "done",
    orderId: data.order.id,
    title,
    buyerName: data.order.buyer?.name?.trim() || null,
    remaining: data.remaining,
  };
}
