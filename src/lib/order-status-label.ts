import type { MessagePath } from "@/components/i18n-provider";
import { ORDER_STEPS, orderStep, type StepOrder } from "@/lib/order-step";
import { SHIPMENT_SHORT_LABEL, type ShipmentStatus } from "@/lib/shipments/rules";

export { isTransitStepActive } from "@/lib/order-step";

type Translate = (path: MessagePath) => string;

/** Un statut ou une étape, en mots. Inconnu : « En cours », jamais le code. */
export function orderStatusLabel(t: Translate, status: string) {
  const known = ORDER_STEPS.find((step) => step === status) ?? "OTHER";
  return t(`orderStatus.${known}`);
}

/** Étape de l'envoi vers une autre ville, tant que la commande est en cours. */
export function shipmentStep(order: { status: string; shipment?: { status: ShipmentStatus } | null }) {
  return ["PAID", "OUT_FOR_DELIVERY"].includes(order.status) ? order.shipment?.status : undefined;
}

/** Ce que la liste et la page affichent : la même étape, avec les mêmes mots. */
export function orderStepLabel(
  t: Translate,
  order: StepOrder & { shipment?: { status: ShipmentStatus } | null },
) {
  const step = shipmentStep(order);
  return step ? SHIPMENT_SHORT_LABEL[step] : orderStatusLabel(t, orderStep(order));
}
