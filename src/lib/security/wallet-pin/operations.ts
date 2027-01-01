/**
 * Toutes les opérations protégées par le PIN. Une route d'argent s'y inscrit et
 * s'enveloppe avec `withWalletPin` ; le défi n'accepte que ces chemins.
 */
import type { Amount } from "@/lib/security/wallet-pin/rules";

type Body = Record<string, any>;

export type Operation = {
  path: RegExp;
  /** Seules certaines actions de la route dépensent. */
  applies?: (body: Body) => boolean;
  /** Pas de débit à surveiller (dépôt, remboursement) : consommé avant d'agir. */
  consume?: "now";
  /** Montant lu dans la demande, comparé au montant confirmé. */
  amountOf?: (body: Body) => Amount;
  /** Suspendu après un changement de numéro ou d'e-mail. */
  hold?: boolean;
  /** Impossible sans PIN : l'écran propose de le créer avant de payer. */
  pinRequired?: boolean;
};

const PREORDER = /^\/api\/shipdeals\/[^/]+\/preorder$/;

export const OPERATIONS = {
  "wallet.transfer": { path: /^\/api\/wallet\/transfer$/, hold: true },
  "wallet.withdraw": { path: /^\/api\/wallet\/withdraw$/, hold: true },
  "wallet.deposit": {
    path: /^\/api\/wallet\/deposit$/,
    // La confirmation suit un dépôt déjà validé (ou vient de l'opérateur).
    applies: (body) => body.action !== "confirm",
    consume: "now",
    amountOf: (body) => ({ currency: body.currency ?? "USD", amountCents: Number(body.amountCents) }),
  },
  "partner.withdraw": { path: /^\/api\/partners\/[^/]+\/withdraw$/, hold: true },
  "cart.checkout": { path: /^\/api\/cart\/checkout$/, pinRequired: true },
  "orders.create": { path: /^\/api\/orders$/ },
  "order.vendor-cancel": { path: /^\/api\/orders\/[^/]+\/vendor-cancel$/, consume: "now" },
  "wanted.checkout": {
    path: /^\/api\/wanted\/[^/]+\/offers\/[^/]+\/checkout$/,
    // Accord hors plateforme : rien ne sort du portefeuille.
    applies: (body) => body.paymentRail !== "OFF_PLATFORM",
  },
  "shipdeal.checkout": { path: /^\/api\/shipdeals\/token\/[^/]+\/checkout$/ },
  "preorder.fee": { path: PREORDER, applies: (body) => body.action === "accept_fee" },
  "preorder.refund": {
    path: PREORDER,
    applies: (body) =>
      body.action === "cancel" ||
      body.action === "unavailable" ||
      (body.action === "resolve_cancel" && body.accept === true),
    consume: "now",
  },
  "shipment.pay": {
    path: /^\/api\/shipments\/[^/]+$/,
    applies: (body) => body.action === "accept" || body.action === "request_delivery",
  },
  "event.tickets": { path: /^\/api\/events\/[^/]+\/checkout$/ },
  "live.pass": { path: /^\/api\/live-passes$/ },
  "shop.pro": { path: /^\/api\/shops\/[^/]+\/pro$/ },
  "product.boost": { path: /^\/api\/products\/[^/]+\/boost$/ },
  "gift.send": { path: /^\/api\/growth\/gifts$/ },
  "live.gift": {
    path: /^\/api\/growth\/lives\/[^/]+$/,
    applies: (body) => body.action === "gift",
  },
} satisfies Record<string, Operation>;

export type OperationKey = keyof typeof OPERATIONS;

/** Ce que la liste des appareils affiche comme dernière action. */
export const ACTION_LABELS: Record<OperationKey | "pin.create", string> = {
  "pin.create": "Code PIN créé",
  "wallet.transfer": "Transfert",
  "wallet.withdraw": "Retrait",
  "wallet.deposit": "Dépôt",
  "partner.withdraw": "Retrait partenaire",
  "cart.checkout": "Paiement du panier",
  "orders.create": "Achat",
  "order.vendor-cancel": "Annulation d’une commande",
  "wanted.checkout": "Paiement d’une offre",
  "shipdeal.checkout": "Achat ShopDeal",
  "preorder.fee": "Frais de précommande",
  "preorder.refund": "Remboursement d’une précommande",
  "shipment.pay": "Paiement d’un transport",
  "event.tickets": "Achat de billets",
  "live.pass": "Forfait direct",
  "shop.pro": "Abonnement ShopPro",
  "product.boost": "Mise en avant d’un article",
  "gift.send": "Cadeau",
  "live.gift": "Cadeau en direct",
};

export const actionLabel = (key: string | null) =>
  key && key in ACTION_LABELS ? ACTION_LABELS[key as keyof typeof ACTION_LABELS] : null;

export function operationOf(key: OperationKey): Operation {
  return OPERATIONS[key];
}

export function findOperation(path: string, body: unknown) {
  const data = (body ?? {}) as Body;
  return (Object.keys(OPERATIONS) as OperationKey[]).find((key) => {
    const operation = operationOf(key);
    return operation.path.test(path) && (operation.applies?.(data) ?? true);
  });
}
