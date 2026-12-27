/**
 * Payer un seul article du panier sans toucher aux autres.
 * Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-cart-pay-single-api.ts
 */
import assert from "node:assert/strict";
import { payCart } from "./pay-cart";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/test|_check$/i.test(dbName)) {
  console.error("Refus : ce test écrit des données, il faut une base de test (nom *_check ou *test*).");
  process.exit(2);
}

type Line = {
  productId: string;
  quantity: number;
  optionColor: string | null;
  optionSize: string | null;
  variantKey: string;
};
type Cart = { items: Line[]; count: number; pieces: number };

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const tag = `var-${Date.now().toString(36)}`;
  let failed = 0;
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  ✗ ${name}\n      ${error instanceof Error ? error.message : error}`);
    }
  }

  async function mkUser(role: string, cents: number) {
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    const wallet = { currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents };
    await prisma.wallet.upsert({ where: { userId: user.id }, create: { userId: user.id, ...wallet }, update: wallet });
    const raw = async (method: string, path: string, body?: unknown) => {
      if (path === "/api/cart/checkout") return payCart(BASE, { cookie }, user.id, body as object);
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
    };
    const call = async (method: string, path: string, body?: unknown) => {
      const { status, data } = await raw(method, path, body);
      assert.ok(status < 300, `${method} ${path} : ${status} ${data?.error ?? ""}`);
      return data;
    };
    return { id: user.id, call, raw };
  }

  console.log(`Payer un seul article — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const seller = await mkUser("seller", 0);
  const buyer = await mkUser("buyer", 1_000_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id, alwaysOpen: true },
  });
  const mkProduct = (title: string, priceCents: number) =>
    prisma.product.create({
      data: { shopId: shop.id, title: `${tag} ${title}`, priceCents, category: "mode", images: [], quantity: 5, status: "ACTIVE" },
    });
  const [a, b] = [await mkProduct("robe", 1000), await mkProduct("sac", 2500)];
  const cart = async () => (await buyer.call("GET", "/api/cart")) as Cart & { paySingle?: boolean };
  const pay = (key: string, cartItemIds?: string[]) =>
    buyer.raw("POST", "/api/cart/checkout", {
      fulfillmentType: "PICKUP",
      contactPhone: "+243970000001",
      idempotencyKey: `${tag}-${key}`,
      ...(cartItemIds ? { cartItemIds } : {}),
    });
  const balance = async () => (await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } })).balanceCents;
  await buyer.call("POST", "/api/cart", { productId: a.id, quantity: 2 });
  await buyer.call("POST", "/api/cart", { productId: b.id, quantity: 1 });
  const lineA = (await cart()).items.find((l) => l.productId === a.id)!.id;

  await step("le serveur annonce qu'il sait payer une partie du panier", async () => {
    assert.equal((await cart()).paySingle, true);
  });

  await step("ligne inconnue : rien n'est débité, le panier reste entier", async () => {
    const before = await balance();
    const res = await pay("unknown-0001", [lineA, "ligne-inconnue"]);
    assert.equal(res.status, 400);
    assert.equal(await balance(), before);
    assert.equal((await cart()).items.length, 2);
  });

  await step("un seul article payé, l'autre reste au panier", async () => {
    const before = await balance();
    const res = await pay("single-000001", [lineA]);
    assert.equal(res.status, 201, res.data?.error);
    assert.equal(res.data.orders.length, 2);
    assert.equal(before - (await balance()), 2000);
    assert.deepEqual((await cart()).items.map((l) => l.productId), [b.id]);
  });

  await step("même envoi répété : pas de second débit, le reste du panier est gardé", async () => {
    const before = await balance();
    const res = await pay("single-000001", [lineA]);
    assert.equal(res.status, 201, res.data?.error);
    assert.equal(res.data.replayed, true);
    assert.equal(await balance(), before);
    assert.equal((await cart()).items.length, 1);
  });

  await step("sans sélection (anciennes applications) : tout le panier", async () => {
    await buyer.call("POST", "/api/cart", { productId: a.id, quantity: 1 });
    const before = await balance();
    const res = await pay("whole-0000001");
    assert.equal(res.status, 201, res.data?.error);
    assert.equal(before - (await balance()), 3500);
    assert.equal((await cart()).items.length, 0);
  });

  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
