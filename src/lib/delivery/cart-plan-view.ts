/** Réponse de `/api/cart/plan` : les courses et collectes que le paiement créera. */
export type CartPlanView = {
  missions: {
    key: string;
    shops: { id: string; name: string; feeCents: number; currency: string }[];
    /** Null : boutiques en monnaies différentes, voir le détail. */
    feeCents: number | null;
    currency: string | null;
    distanceKm: number;
    etaMinutes: number;
    courier: boolean;
    selfDelivery: boolean;
  }[];
  collects: {
    key: string;
    shops: string[];
    lead: string;
    from: string;
    to: string;
    feeCents: number;
    currency: string;
    savingCents: number;
  }[];
  unavailable: { shopId: string; error: string }[];
  shippingCents: number;
};
