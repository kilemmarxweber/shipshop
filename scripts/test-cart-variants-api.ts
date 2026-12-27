/**
 * La couleur et la taille choisies suivent l'article : panier → commande.
 * Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-cart-variants-api.ts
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

  console.log(`Variantes du panier — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const seller = await mkUser("seller", 0);
  const buyer = await mkUser("buyer", 1_000_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id, alwaysOpen: true },
  });
  const product = await prisma.product.create({
    data: {
      shopId: shop.id,
      title: `${tag} robe`,
      priceCents: 1000,
      category: "mode",
      images: [],
      quantity: 5,
      status: "ACTIVE",
      colors: ["Noir", "Rouge"],
      sizes: ["M", "XL"],
    },
  });
  const add = (body: Record<string, unknown>) =>
    buyer.call("POST", "/api/cart", { productId: product.id, ...body }) as Promise<Cart>;
  const lines = (cart: Cart) =>
    cart.items
      .filter((l) => l.productId === product.id)
      .map((l) => `${l.optionColor} ${l.optionSize} x${l.quantity}`)
      .sort();

  await step("deux variantes : deux lignes, deux articles comptés", async () => {
    await add({ optionColor: "noir", optionSize: "xl", quantity: 1, increment: true });
    const cart = await add({ optionColor: "Rouge", optionSize: "M", quantity: 2, increment: true });
    assert.deepEqual(lines(cart), ["Noir XL x1", "Rouge M x2"]);
    assert.equal(cart.count, 2);
    assert.equal(cart.pieces, 3);
  });

  await step("quantité changée sur la bonne ligne", async () => {
    const cart = await add({ optionColor: "Noir", optionSize: "XL", quantity: 2 });
    assert.deepEqual(lines(cart), ["Noir XL x2", "Rouge M x2"]);
  });

  await step("le stock compte toutes les variantes", async () => {
    const res = await buyer.raw("POST", "/api/cart", {
      productId: product.id,
      optionColor: "Rouge",
      optionSize: "M",
      quantity: 4,
    });
    assert.equal(res.status, 400);
  });

  await step("couleur inconnue refusée", async () => {
    const res = await buyer.raw("POST", "/api/cart", { productId: product.id, optionColor: "Vert", optionSize: "M" });
    assert.equal(res.status, 400);
  });

  await step("ancienne application (sans variante) : pas de ligne en plus", async () => {
    const cart = await add({ quantity: 1 });
    assert.equal(cart.items.filter((l) => l.productId === product.id).length, 2);
  });

  await step("retirer une variante garde l'autre", async () => {
    const black = (await buyer.call("GET", "/api/cart")) as Cart;
    const key = black.items.find((l) => l.optionColor === "Noir")!.variantKey;
    const cart = (await buyer.call(
      "DELETE",
      `/api/cart?productId=${product.id}&variant=${encodeURIComponent(key)}`,
    )) as Cart;
    assert.equal(lines(cart).length, 1);
    assert.match(lines(cart)[0]!, /^Rouge M/);
  });

  await step("payé : la commande et la facture gardent la variante", async () => {
    await add({ optionColor: "Noir", optionSize: "XL", quantity: 1 });
    const paid = (await buyer.call("POST", "/api/cart/checkout", {
      fulfillmentType: "PICKUP",
      contactPhone: "+243970000001",
      idempotencyKey: `${tag}-pay-000001`,
    })) as { checkoutId: string; orders: { id: string }[] };
    const orders = await prisma.order.findMany({
      where: { id: { in: paid.orders.map((o) => o.id) } },
      select: { id: true, optionColor: true, optionSize: true },
    });
    const got = orders.map((o) => `${o.optionColor} ${o.optionSize}`);
    assert.ok(got.includes("Noir XL"), got.join());
    assert.ok(got.includes("Rouge M"), got.join());
    const noir = orders.find((o) => o.optionColor === "Noir")!;
    const detail = await buyer.call("GET", `/api/orders/${noir.id}`);
    assert.equal(detail.order.optionSize, "XL");
    const invoice = await buyer.call("GET", `/api/checkouts/${paid.checkoutId}`);
    assert.match(JSON.stringify(invoice), /robe · Noir · XL/);
  });

  await prisma.$disconnect();
  console.log(failed ? `\n${failed} scénario(s) en échec` : "\nTous les scénarios passent");
  process.exit(failed ? 1 : 0);
}

void main();
