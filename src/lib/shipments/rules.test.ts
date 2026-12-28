import assert from "node:assert/strict";
import {
  allowedActions,
  blockedBy,
  canAct,
  courierFacts,
  OPEN_SHIPMENTS,
  openIssue,
  paidCents,
  quoteTotal,
  restingStatus,
  sameCode,
  SHIPPED,
  type ShipmentFacts,
} from "./rules";

const facts = (paid: number, more: Partial<ShipmentFacts> = {}): ShipmentFacts => ({
  paidCents: paid,
  hasPartner: false,
  parcelOut: false,
  tripMade: false,
  issueOpen: false,
  freeRun: false,
  ...more,
});

// Le client décide du prix, jamais la boutique ni l'équipe à sa place.
for (const action of ["accept", "decline", "receive"] as const) {
  assert.ok(!canAct(action, "SHOP", "QUOTED") && !canAct(action, "SHOP", "IN_TRANSIT"));
  assert.ok(!canAct(action, "TEAM", "QUOTED") && !canAct(action, "TEAM", "IN_TRANSIT"));
}
// Le client ne pèse pas, ne propose pas de prix et ne déclare pas la remise.
for (const action of ["quote", "withdraw", "hand_over", "arrive", "set_partner", "partner_receive", "assign_courier", "problem", "refund"] as const) {
  for (const status of [...OPEN_SHIPMENTS, "RECEIVED", "CANCELLED"] as const) {
    assert.ok(!canAct(action, "BUYER", status), `${action} ${status}`);
  }
}
// Pas de remise au transporteur avant le paiement.
for (const status of ["TO_WEIGH", "QUOTED", "DECLINED"] as const) assert.ok(!canAct("hand_over", "SHOP", status));
assert.ok(canAct("hand_over", "SHOP", "READY"));
// Colis parti : plus de nouveau prix.
for (const status of SHIPPED) assert.ok(!canAct("quote", "SHOP", status));
// Rembourser après la remise : l'équipe seulement.
assert.ok(!canAct("refund", "SHOP", "IN_TRANSIT"));
assert.ok(canAct("refund", "TEAM", "IN_TRANSIT"));
assert.ok(!canAct("refund", "TEAM", "READY"));

assert.deepEqual(allowedActions("BUYER", "QUOTED", facts(0)), ["accept", "decline"]);
assert.deepEqual(allowedActions("BUYER", "TO_WEIGH", facts(0)), []);
assert.deepEqual(allowedActions("BUYER", "ARRIVED", facts(500)), ["report_issue", "receive"]);
assert.deepEqual(allowedActions("SHOP", "QUOTED", facts(0)), ["quote", "withdraw"]);
assert.deepEqual(allowedActions("SHOP", "READY", facts(500)), ["quote", "hand_over", "problem"]);
assert.deepEqual(allowedActions("TEAM", "IN_TRANSIT", facts(500)), ["arrive", "set_partner", "problem", "refund"]);
assert.deepEqual(allowedActions("TEAM", "IN_TRANSIT", facts(0)), ["arrive", "set_partner", "problem"]);
assert.deepEqual(allowedActions("TEAM", "CANCELLED", facts(500)), ["refund"]);
assert.deepEqual(allowedActions("SHOP", "RECEIVED", facts(500)), []);

// Le partenaire reçoit, affecte un livreur et signale ; il ne touche ni au prix, ni à la réception du client.
const held = { hasPartner: true };
assert.deepEqual(allowedActions("PARTNER", "IN_TRANSIT", facts(0, held)), ["partner_receive", "problem"]);
assert.deepEqual(allowedActions("PARTNER", "AT_PARTNER", facts(0, held)), ["problem", "check_code"]);
assert.deepEqual(allowedActions("PARTNER", "TO_DELIVER", facts(0, held)), ["cancel_delivery", "assign_courier", "problem"]);
for (const status of ["TO_WEIGH", "QUOTED", "DECLINED", "RECEIVED", "CANCELLED"] as const) {
  assert.deepEqual(allowedActions("PARTNER", status, facts(500, held)), [], status);
}
// Sans partenaire désigné, personne ne peut déclarer la réception.
assert.ok(blockedBy("partner_receive", "TEAM", facts(500)));
// La boutique ne gère pas les derniers kilomètres.
assert.deepEqual(allowedActions("SHOP", "TO_DELIVER", facts(500, held)), ["problem"]);

// Le client choisit : retirer, ou payer une livraison ; il peut y renoncer avant qu'un livreur se déplace.
assert.deepEqual(allowedActions("BUYER", "AT_PARTNER", facts(500, held)), ["request_delivery", "report_issue", "receive"]);
// Code vérifié ou problème signalé : plus de livraison à payer.
assert.deepEqual(allowedActions("BUYER", "AT_PARTNER", facts(500, { ...held, parcelOut: true })), ["report_issue", "receive"]);
assert.deepEqual(allowedActions("BUYER", "AT_PARTNER", facts(500, { ...held, issueOpen: true })), ["receive"]);
// Ni la boutique ni le client ne vérifient le code, et jamais avant que le partenaire ait le colis.
// Envoi qui remplace un colis perdu : la boutique expédie sans rien faire payer.
assert.deepEqual(allowedActions("SHOP", "READY", facts(0, { freeRun: true })), ["hand_over", "problem"]);
assert.ok(!canAct("check_code", "SHOP", "AT_PARTNER") && !canAct("check_code", "BUYER", "AT_PARTNER"));
assert.ok(!canAct("check_code", "PARTNER", "ARRIVED") && canAct("check_code", "TEAM", "AT_PARTNER"));
// Après la confirmation, c'est « Signaler un souci » sur la commande.
assert.ok(!canAct("report_issue", "BUYER", "RECEIVED") && !canAct("report_issue", "PARTNER", "AT_PARTNER"));
assert.deepEqual(allowedActions("BUYER", "TO_DELIVER", facts(500, held)), ["cancel_delivery", "receive"]);
assert.deepEqual(allowedActions("BUYER", "TO_DELIVER", facts(500, { ...held, tripMade: true })), ["receive"]);
assert.ok(!blockedBy("cancel_delivery", "PARTNER", facts(0, { ...held, tripMade: true })));
// Colis dans les mains du livreur : ni changement de livreur, ni remboursement.
for (const role of ["PARTNER", "TEAM", "BUYER"] as const) {
  const actions = allowedActions(role, "DELIVERING", facts(500, { ...held, parcelOut: true }));
  assert.ok(!actions.includes("assign_courier") && !actions.includes("cancel_delivery"), role);
}

const trip = (deliveryStage: string | null, picked: boolean, scanned = false) => ({
  courierId: deliveryStage ? "c1" : null,
  courierPickedUpAt: picked ? new Date() : null,
  deliveryStage,
  pickupReceipt: { scannedAt: scanned ? new Date() : null },
});
assert.deepEqual(courierFacts([trip(null, false)]), { parcelOut: false, tripMade: false });
assert.deepEqual(courierFacts([trip("ASSIGNED", false)]), { parcelOut: false, tripMade: false });
assert.deepEqual(courierFacts([trip("IN_TRANSIT", true)]), { parcelOut: true, tripMade: false });
// Échec : le livreur a encore le colis tant qu'il ne l'a pas rapporté.
assert.deepEqual(courierFacts([trip("DELIVERY_FAILED", true)]), { parcelOut: true, tripMade: false });
assert.deepEqual(courierFacts([trip("RETURNED", true)]), { parcelOut: false, tripMade: true });
assert.deepEqual(courierFacts([trip("RETURNED", true), trip("IN_TRANSIT", true)]), { parcelOut: true, tripMade: true });
// QR scanné : le client a son colis.
assert.deepEqual(courierFacts([trip("ASSIGNED", false, true)]), { parcelOut: true, tripMade: false });

// Seuls les devis acceptés comptent ; un complément s'ajoute au premier.
assert.equal(
  paidCents([
    { status: "ACCEPTED", dueCents: 1000 },
    { status: "ACCEPTED", dueCents: 250 },
    { status: "PROPOSED", dueCents: 400 },
    { status: "REFUNDED", dueCents: 900 },
    { status: "REFUND_DUE", dueCents: 900 },
  ]),
  1250,
);
assert.equal(restingStatus(0), "TO_WEIGH");
assert.equal(restingStatus(0, true), "DECLINED");
// Complément refusé : le transport déjà payé reste valable.
assert.equal(restingStatus(1000, true), "READY");

// Envoi international : transport, douane et autres frais, chacun compté une fois.
assert.equal(quoteTotal({ amountCents: 4000, customsCents: 1000, feesCents: 500 }), 5500);
assert.equal(quoteTotal({ amountCents: 375, customsCents: 0, feesCents: 0 }), 375);
// Un signalement reste ouvert jusqu'à un nouveau code vérifié, la réception ou une perte déclarée.
const said = (type: string, actorRole: string | null = "BUYER") => ({ type, actorRole });
assert.ok(openIssue([said("CODE_CHECKED", "PARTNER"), said("PROBLEM")]));
assert.ok(openIssue([said("PROBLEM"), said("DELAYED", "PARTNER"), said("PROBLEM", "PARTNER")]));
assert.equal(openIssue([said("PROBLEM", "PARTNER")]), null);
for (const after of ["CODE_CHECKED", "RECEIVED", "LOSS_DECLARED"]) {
  assert.equal(openIssue([said("PROBLEM"), said(after, "PARTNER")]), null, after);
}

// Code saisi : casse, espaces, tirets et « CS » sans importance ; rien d'autre.
for (const typed of ["CS-AB12CD", "cs ab12cd", "AB12CD", "ab1 2cd"]) assert.ok(sameCode(typed, "CS-AB12CD"), typed);
for (const typed of ["", "-", "AB12CE", "AB12C", "SS-AB12CD"]) assert.ok(!sameCode(typed, "CS-AB12CD"), typed);
assert.ok(sameCode("csx1yz", "CS-CSX1YZ"), "un code qui commence par CS");
console.log("shipment rules: ok");
