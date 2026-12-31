import assert from "node:assert/strict";
import { variantKey } from "../shipdeal-preorder/variant";
import {
  canAssignRole,
  isShopRole,
  permissionsOf,
  roleCan,
  rolesWith,
  SHOP_PERMISSIONS,
  SHOP_ROLES,
  stockOnlyIssue,
} from "./roles";

// Propriétaire et équipe Kwetu Shop : tout.
for (const permission of SHOP_PERMISSIONS) {
  assert.equal(roleCan("OWNER", permission), true);
  assert.equal(roleCan("PLATFORM", permission), true);
}
// Aucun équipier ne touche à l'argent ni aux réglages.
for (const role of SHOP_ROLES) assert.equal(roleCan(role, "owner"), false, role);
assert.equal(roleCan(null, "catalog.read"), false);
assert.equal(roleCan(undefined, "orders.read"), false);

// Grille.
assert.deepEqual(permissionsOf("VIEWER"), ["catalog.read", "orders.read", "sales.read"]);
assert.deepEqual(permissionsOf("STOCK_MANAGER"), ["catalog.read", "stock.write"]);
assert.deepEqual(permissionsOf("ORDER_MANAGER"), ["catalog.read", "orders.read", "orders.manage"]);
assert.deepEqual(permissionsOf("PRODUCT_MANAGER"), ["catalog.read", "catalog.write", "stock.write"]);
assert.equal(roleCan("MANAGER", "team.manage"), false);
assert.equal(roleCan("MANAGER", "orders.cancel"), true);
assert.equal(roleCan("ORDER_MANAGER", "orders.cancel"), false);
assert.equal(roleCan("ORDER_MANAGER", "sales.read"), false);
assert.equal(roleCan("ADMIN", "team.manage"), true);
assert.equal(roleCan("PRODUCT_MANAGER", "promo.manage"), false);
// Tout équipier voit le catalogue (c'est ce qui le fait apparaître dans « Mes boutiques »).
assert.deepEqual(rolesWith("catalog.read"), [...SHOP_ROLES]);
assert.deepEqual(rolesWith("team.manage"), ["ADMIN"]);
assert.deepEqual(rolesWith("owner"), []);
assert.equal(isShopRole("ADMIN"), true);
assert.equal(isShopRole("OWNER"), false);
assert.equal(isShopRole("admin"), false);

// Qui nomme qui.
assert.equal(canAssignRole("OWNER", "ADMIN"), true);
assert.equal(canAssignRole("ADMIN", "ADMIN"), false);
assert.equal(canAssignRole("ADMIN", "VIEWER"), true);
assert.equal(canAssignRole("MANAGER", "VIEWER"), false);
assert.equal(canAssignRole(null, "VIEWER"), false);

// Gestionnaire des stocks : seulement le stock.
const stored = [
  { variantKey: "noir|m", priceCents: 1000, sku: "A" },
  { variantKey: "noir|l", priceCents: 1200, sku: null },
];
assert.equal(stockOnlyIssue({ quantity: 4 }, [], variantKey), null);
assert.equal(stockOnlyIssue({ title: "x" }, [], variantKey), "Ton rôle permet seulement de changer le stock");
assert.equal(stockOnlyIssue({ quantity: 4, priceCents: 900 }, [], variantKey), "Ton rôle permet seulement de changer le stock");
assert.equal(stockOnlyIssue({ quantity: 4, title: undefined }, [], variantKey), null);
assert.equal(
  stockOnlyIssue(
    {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 9, sku: "A" },
        { optionColor: "noir", optionSize: "L", priceCents: 1200, quantity: 0, sku: "" },
      ],
    },
    stored,
    variantKey,
  ),
  null,
);
assert.equal(
  stockOnlyIssue(
    { variants: [{ optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 9, sku: "A" }] },
    stored,
    variantKey,
  ),
  "Ton rôle ne permet pas d'ajouter ou de retirer une variante",
);
assert.equal(
  stockOnlyIssue(
    {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1100, quantity: 9, sku: "A" },
        { optionColor: "Noir", optionSize: "L", priceCents: 1200, quantity: 0 },
      ],
    },
    stored,
    variantKey,
  ),
  "Ton rôle ne permet pas de changer un prix",
);
assert.equal(
  stockOnlyIssue(
    {
      variants: [
        { optionColor: "Noir", optionSize: "M", priceCents: 1000, quantity: 9, sku: "B" },
        { optionColor: "Noir", optionSize: "L", priceCents: 1200, quantity: 0 },
      ],
    },
    stored,
    variantKey,
  ),
  "Ton rôle ne permet pas de changer une référence",
);
assert.equal(
  stockOnlyIssue(
    {
      variants: [
        { optionColor: "Rouge", optionSize: "M", priceCents: 1000, quantity: 9, sku: "A" },
        { optionColor: "Noir", optionSize: "L", priceCents: 1200, quantity: 0 },
      ],
    },
    stored,
    variantKey,
  ),
  "Ton rôle ne permet pas d'ajouter ou de retirer une variante",
);

console.log("rôles par boutique : tous les tests passent");
