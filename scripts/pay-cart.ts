/**
 * Paiements dans les scénarios de test : le panier exige un code PIN, qui
 * protège ensuite aussi la commande directe (`path`). Crée le PIN au premier
 * appel, ouvre la validation, puis paie.
 */
const PIN = "2580";
const ready = new Set<string>();

export const paidPath = (method: string, path: string) =>
  method === "POST" && (path === "/api/cart/checkout" || path === "/api/orders");

export async function payCart(
  base: string,
  auth: Record<string, string>,
  userId: string,
  body: object,
  path = "/api/cart/checkout",
  password = "Test-only-9x!kv",
) {
  const send = async (to: string, payload: object, extra: Record<string, string> = {}) => {
    const response = await fetch(`${base}${to}`, {
      method: "POST",
      headers: {
        ...auth,
        origin: base,
        "content-type": "application/json",
        "x-shipshop-install-id": `test-${userId}`,
        ...extra,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    let data: unknown = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* page HTML */
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: data as any, text };
  };
  if (!ready.has(userId)) {
    const made = await send("/api/wallet/pin", { pin: PIN, confirmPin: PIN, currentPassword: password });
    if (made.status !== 200) return made;
    ready.add(userId);
  }
  const amounts = [{ currency: "USD", amountCents: 10_000_000 }];
  const open = await send("/api/wallet/challenge", { path, body, amounts });
  if (open.status !== 200) return open;
  return send(path, body, { "x-payment-challenge": open.data.challengeId, "x-wallet-pin": PIN });
}
