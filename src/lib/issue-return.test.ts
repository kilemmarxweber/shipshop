import assert from "node:assert/strict";
import { issueOpenedMeta, issueReturnMeta, issueRunMeta, readIssueFile } from "./issue-return";

const opened = issueOpenedMeta("a", ["/api/uploads/1.jpg"]);

assert.deepEqual(readIssueFile("a", []), { photos: [], returnState: "NONE", redeliver: false });
assert.deepEqual(readIssueFile("a", [null, { action: "pickup" }, opened]), {
  photos: ["/api/uploads/1.jpg"],
  returnState: "NONE",
  redeliver: false,
});
// L'accord vient avant la réception ; un second accord ne revient pas en arrière.
assert.equal(readIssueFile("a", [opened, issueReturnMeta("a", "AUTHORIZED")]).returnState, "AUTHORIZED");
assert.equal(
  readIssueFile("a", [issueReturnMeta("a", "AUTHORIZED"), issueReturnMeta("a", "RECEIVED"), issueReturnMeta("a", "AUTHORIZED")])
    .returnState,
  "RECEIVED",
);
// Un ancien signalement de la même commande ne compte pas pour le nouveau.
assert.deepEqual(readIssueFile("b", [opened, issueReturnMeta("a", "RECEIVED")]), { photos: [], returnState: "NONE", redeliver: false });

// Rendu, puis proposé, puis livré à nouveau : l'article est chez le client, un autre retour est possible.
const back = [issueReturnMeta("a", "AUTHORIZED"), issueReturnMeta("a", "RECEIVED")];
const asked = [...back, issueRunMeta("a", "asked"), issueRunMeta("a", "paid"), issueRunMeta("a", "picked")];
assert.deepEqual(readIssueFile("a", asked), { photos: [], returnState: "RECEIVED", redeliver: true });
const sent = [...asked, issueRunMeta("a", "sent")];
assert.deepEqual(readIssueFile("a", sent), { photos: [], returnState: "NONE", redeliver: false });
assert.equal(readIssueFile("a", [...sent, issueReturnMeta("a", "AUTHORIZED")]).returnState, "AUTHORIZED");
// Course annulée : la proposition reste ouverte.
assert.equal(readIssueFile("a", [...asked, issueRunMeta("a", "cancelled")]).redeliver, true);

console.log("issue-return.test.ts OK");
