import { NextResponse } from "next/server";
import { assertChipShopOwner } from "@/lib/kyc";
import { managedPartnerScope } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { createPartner, createPartnerSchema } from "@/lib/people/partners";
import { listManagedPartners, parseListParams } from "@/lib/people/queries";

/**
 * GET ?q=&status=&joined=&page= — partenaires que je gère (tous pour
 * l'équipe Kwetu Shop). `role` dit ce que l'app peut proposer ; `detailed` : le
 * serveur accepte l'adresse détaillée et plusieurs moyens de transport.
 */
export function GET(req: Request) {
  return peopleRoute("read", async (userId) => {
    const scope = await managedPartnerScope(userId);
    if (!scope.isPlatform && scope.companyIds.length === 0) {
      return NextResponse.json({ items: [], page: 1, pageSize: 20, total: 0, hasMore: false, role: "none", detailed: true });
    }
    const page = await listManagedPartners(scope.companyIds, parseListParams(new URL(req.url).searchParams));
    return NextResponse.json({ ...page, role: scope.isPlatform ? "platform" : "partner", detailed: true });
  });
}

/** POST — crée un partenaire (équipe Kwetu Shop uniquement). */
export function POST(req: Request) {
  return peopleRoute("write", async (userId) => {
    const platform = await assertChipShopOwner(userId);
    if (!platform.isOwner) return jsonError(403, "Réservé à l'équipe Kwetu Shop", "FORBIDDEN");
    const input = createPartnerSchema.parse(await readJson(req));
    const company = await createPartner(userId, input);
    return NextResponse.json({ partner: { id: company.id, name: company.legalName } }, { status: 201 });
  });
}
