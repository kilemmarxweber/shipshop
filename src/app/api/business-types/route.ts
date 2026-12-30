import { NextResponse } from "next/server";
import { listBusinessTypes } from "@/lib/business/business.server";
import { BUSINESS_SECTORS } from "@/lib/business/fields";

/** Types proposés par « Devenir Business », avec leurs champs. Public. */
export async function GET() {
  try {
    const types = await listBusinessTypes();
    return NextResponse.json(
      { sectors: BUSINESS_SECTORS, types },
      // Une modification dans l'admin se voit en une minute au plus.
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
    );
  } catch (error) {
    console.error("[business-types]", error);
    return NextResponse.json({ error: "Types indisponibles" }, { status: 500 });
  }
}
