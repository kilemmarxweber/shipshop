import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  EventStatus,
  ExternalPlatform,
  ImportJobStatus,
  OrderIssueStatus,
  OrderIssueType,
  OrderStatus,
  PlatformFeeKind,
  ShipDealStatus,
  SyncJobMode,
  TicketRefundStatus,
  TicketStatus,
  WalletTxnStatus,
  WalletTxnType,
  WantedOfferStatus,
  WantedRequestStatus,
} from "@/generated/prisma/enums";
import { ISSUE_STATUS_LABELS, STATUS_NOTE_FR } from "./delivery/event-note";
import { GIFT_CATALOG } from "./growth/constants";
import { STATUS_WORDS, statusWord, walletEntryWord } from "./status-words";

// Chaque code de la base a son mot : une valeur ajoutée au schéma sans mot fait échouer ce test.
const LISTS: [keyof typeof STATUS_WORDS, Record<string, string>][] = [
  ["ticket", TicketStatus],
  ["event", EventStatus],
  ["ticketRefund", TicketRefundStatus],
  ["wanted", WantedRequestStatus],
  ["wantedOffer", WantedOfferStatus],
  ["shipdeal", ShipDealStatus],
  ["wallet", WalletTxnStatus],
  ["fee", PlatformFeeKind],
  ["issue", OrderIssueType],
  ["importJob", ImportJobStatus],
  ["syncMode", SyncJobMode],
  ["platform", ExternalPlatform],
];
for (const [list, codes] of LISTS) {
  for (const code of Object.values(codes)) {
    assert.notEqual(statusWord(list, code), "Autre", `${list} : ${code} sans mot`);
  }
}
for (const status of Object.values(OrderIssueStatus)) assert.ok(ISSUE_STATUS_LABELS[status], status);
for (const status of Object.values(OrderStatus)) assert.ok(STATUS_NOTE_FR[status], status);
for (const gift of GIFT_CATALOG) assert.equal(statusWord("gift", gift.kind), gift.label);

assert.equal(statusWord("ticket", "SOMETHING_NEW"), "Autre");
assert.equal(statusWord("wallet", null), "Autre");

// Portefeuille : le mot dit à quoi correspond la ligne.
assert.equal(walletEntryWord({ type: "PLATFORM_FEE", reference: "BOOST-ab12", metadata: { days: 7 } }), "ShopBoost");
assert.equal(walletEntryWord({ type: "PLATFORM_FEE", reference: "PRO-ab12", metadata: { kind: "SHIPPRO" } }), "Abonnement ShopPro");
assert.equal(walletEntryWord({ type: "ESCROW_RELEASE", reference: null }), "Vente encaissée");
assert.equal(walletEntryWord({ type: "ESCROW_RELEASE", metadata: { kind: "ticket" } }), "Billet vendu");
for (const type of Object.values(WalletTxnType)) {
  assert.doesNotMatch(walletEntryWord({ type }), /_/, type);
}

// Même fichier dans l'app jumelle, à côté : shop ↔ ShipShop, shop-audit ↔ ShipShop-audit.
const twin = `../${basename(process.cwd()).replace(/^shop/, "ShipShop")}`;
for (const app of [twin, "../ShipShop"]) {
  const copy = `${app}/src/status-words.ts`;
  if (!existsSync(copy)) continue;
  const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  assert.equal(read(copy), read("src/lib/status-words.ts"), `${copy} doit rester identique`);
  break;
}

console.log("status-words: OK");
