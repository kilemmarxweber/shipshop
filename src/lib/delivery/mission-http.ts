import { requirePlatformDeliveryAdmin } from "@/lib/delivery-access";
import { partnerAccess } from "@/lib/people/access";

/** Sans société : équipe Kuetu Shop seulement. Avec : un de ses responsables. */
export async function missionActor(userId: string, companyId: string | null | undefined) {
  if (companyId) {
    const access = await partnerAccess(userId, companyId);
    return access.ok ? { ok: true as const, companyId } : access;
  }
  const platform = await requirePlatformDeliveryAdmin(userId);
  return platform.ok ? { ok: true as const, companyId: undefined } : platform;
}
