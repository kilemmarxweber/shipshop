import type { ExternalConnection } from "@/generated/prisma/client";

export function publicConnection(row: ExternalConnection) {
  return {
    id: row.id,
    platform: row.platform,
    kind: row.kind,
    status: row.status,
    externalAccountId: row.externalAccountId,
    externalAccountName: row.externalAccountName,
    scopes: row.scopes,
    lastSyncAt: row.lastSyncAt,
    connectedAt: row.connectedAt,
    lastError: row.lastError,
    tokenExpiresAt: row.tokenExpiresAt,
    // Never return accessTokenEnc / refreshTokenEnc
  };
}
