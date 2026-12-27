import assert from "node:assert/strict";
import { Prisma } from "@/generated/prisma/client";

/**
 * Sentry 169765046, 169765062 et 169416591 : après une régénération du schéma, le
 * serveur de développement gardait l'ancien client. Ici, un client gardé en
 * mémoire répond à toutes les anciennes vérifications mais date d'un autre schéma.
 */
const shared = globalThis as unknown as Record<string, unknown>;
const old = new Proxy({}, { get: () => ({ findMany() {}, findUnique() {} }) });
shared.prisma = old;
shared.prismaSchemaRev = 79;
shared.prismaSchemaKey = "schéma précédent";
// Aucune requête n'est envoyée : l'adresse ne sert qu'à construire le client.
process.env.DATABASE_URL ??= "postgresql://aucune@127.0.0.1:1/aucune";

async function main() {
  const { prisma } = await import("./prisma");
  assert.notEqual(prisma, old, "client périmé remplacé");
  for (const model of Object.values(Prisma.ModelName)) {
    const name = `${model[0]!.toLowerCase()}${model.slice(1)}` as keyof typeof prisma;
    const delegate = prisma[name] as unknown as { updateMany?: unknown };
    assert.equal(typeof delegate?.updateMany, "function", `prisma.${String(name)}.updateMany`);
  }
  assert.ok("companyId" in Prisma.WithdrawalScalarFieldEnum, "withdrawal.companyId");
  console.log("prisma-client: ok");
}

void main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
