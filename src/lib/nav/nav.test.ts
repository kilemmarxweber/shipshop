import { strict as assert } from "node:assert";
import { createBackLevels, sameStep } from "./back-levels";
import { previousPage, type HistoryEntry } from "./history";
import { pageShift, readDirection, shouldGoBack, startsAtEdge, swipeProgress } from "./swipe-rules";

// Départ du geste : bord gauche seulement, même quand l'app est centrée.
assert.equal(startsAtEdge(0), true);
assert.equal(startsAtEdge(32), true);
assert.equal(startsAtEdge(33), false);
assert.equal(startsAtEdge(410, 400), true);
assert.equal(startsAtEdge(390, 400), false);

// Sens : trop tôt, retour, défilement vertical, vers la gauche, en biais.
assert.equal(readDirection(4, 3), "wait");
assert.equal(readDirection(14, 3), "swipe");
assert.equal(readDirection(3, 14), "other");
assert.equal(readDirection(-14, 0), "other");
assert.equal(readDirection(14, 13), "other");

// Seuils : long et lent, court et vif, trop court, doigt reparti en arrière.
assert.equal(shouldGoBack(84, 0), true);
assert.equal(shouldGoBack(83, 0), false);
assert.equal(shouldGoBack(40, 0.6), true);
assert.equal(shouldGoBack(20, 2), false);
assert.equal(shouldGoBack(120, -0.4), false);
assert.equal(swipeProgress(42), 0.5);
assert.equal(swipeProgress(500), 1);
assert.equal(swipeProgress(-10), 0);
assert.equal(pageShift(-5), 0);
assert.ok(pageShift(60) > pageShift(20) && pageShift(1000) <= 28);

// Niveaux : fenêtre, puis étape de la page, puis page précédente.
{
  let clock = 0;
  const calls: string[] = [];
  const levels = createBackLevels(() => clock, 350);
  const dropPage = levels.setPage({ fallback: "/shops" });
  const dropStep = levels.setPage({ onBack: () => calls.push("étape") });
  const dropA = levels.openLevel({ close: () => calls.push("A") });
  const dropB = levels.openLevel({ close: () => calls.push("B") });
  const run = () => {
    const step = levels.next();
    if (step.kind === "level") step.level.close();
    else if (step.kind === "page") step.onBack();
    else calls.push(`quitter ${step.fallback}`);
  };
  run();
  dropB();
  run();
  dropA();
  run();
  dropStep();
  run();
  dropPage();
  run();
  assert.deepEqual(calls, ["B", "A", "étape", "quitter /shops", "quitter undefined"]);

  // Fermé dans le désordre : le dernier encore ouvert reste au-dessus.
  const dropC = levels.openLevel({ close: () => calls.push("C") });
  const dropD = levels.openLevel({ close: () => calls.push("D") });
  dropC();
  dropC(); // deux fois : sans effet
  assert.equal(levels.next().kind, "level");
  dropD();
  assert.equal(levels.top(), null);

  // Un seul retour par geste.
  assert.equal(levels.take(), true);
  clock = 349;
  assert.equal(levels.take(), false);
  clock = 350;
  assert.equal(levels.take(), true);

  // Saisie et opération en cours, plusieurs gardes à la fois.
  assert.deepEqual(levels.pageState(), { dirty: false, busy: false });
  let dirty = true;
  const dropGuard = levels.guardPage(() => ({ dirty }));
  const dropBusy = levels.guardPage(() => ({ busy: true }));
  assert.deepEqual(levels.pageState(), { dirty: true, busy: true });
  dirty = false;
  dropBusy();
  assert.deepEqual(levels.pageState(), { dirty: false, busy: false });
  dropGuard();

  // Pendant un geste : une page qui finit de charger ne l'annule pas, une fenêtre oui.
  const before = levels.next();
  const dropLate = levels.setPage({ fallback: "/orders" });
  assert.equal(sameStep(before, levels.next()), true);
  const dropE = levels.openLevel({ close: () => undefined });
  assert.equal(sameStep(before, levels.next()), false);
  const onE = levels.next();
  assert.equal(sameStep(onE, levels.next()), true);
  const dropF = levels.openLevel({ close: () => undefined });
  assert.equal(sameStep(onE, levels.next()), false);
  dropF();
  dropE();
  dropLate();

  let seen = 0;
  const stop = levels.subscribe(() => (seen += 1));
  levels.openLevel({ close: () => undefined })();
  stop();
  levels.openLevel({ close: () => undefined })();
  assert.equal(seen, 2);
}

// Historique : une page à la fois, sans jamais sortir de l'app.
const entry = (index: number, path: string, sameDocument = true): HistoryEntry => ({
  index,
  key: `k${index}`,
  url: `https://shipshop.test${path}`,
  sameDocument,
});
const pages = (...paths: string[]) => paths.map((path, index) => entry(index, path));

const admin = pages("/shops", "/shops/reports", "/shops/users", "/shops/users/s1/partners", "/shops/users/s1/partners/p1");
for (let at = admin.length - 1; at > 0; at -= 1) {
  assert.deepEqual(previousPage(admin, at), { kind: "history", steps: 1, key: `k${at - 1}` });
}
assert.equal(previousPage(admin, 0), null);

// Un filtre dans l'adresse est gardé ; la même page deux fois ne compte qu'une fois.
assert.deepEqual(previousPage(pages("/shops/products?q=sac", "/product/1"), 1), { kind: "history", steps: 1, key: "k0" });
assert.deepEqual(previousPage(pages("/wallet", "/orders", "/orders"), 2), { kind: "history", steps: 2, key: "k0" });

// Connexion et page de paiement : sautées une fois passées, sauf entre elles.
assert.deepEqual(previousPage(pages("/", "/auth/login", "/wallet"), 2), { kind: "history", steps: 2, key: "k0" });
assert.equal(previousPage(pages("/auth/login", "/wallet"), 1), null);
assert.deepEqual(previousPage(pages("/auth/login", "/auth/register"), 1), { kind: "history", steps: 1, key: "k0" });

// Après un rechargement : bonne page, sans tout recharger.
assert.deepEqual(previousPage([entry(0, "/orders?tab=done", false), entry(1, "/orders/9")], 1), { kind: "replace", href: "/orders?tab=done" });

console.log("nav: ok");
