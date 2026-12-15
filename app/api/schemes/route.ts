import { NextResponse } from "next/server";
import {
  findSchemeFast,
  getCatalogStats,
  loadAllSchemes,
  loadSchemesByJurisdiction,
} from "@/lib/schemes-loader";
import { SCHEME_REDIRECTS } from "@/lib/scheme-redirects";

export async function GET(request: Request) {
  const stats = getCatalogStats();

  if (request?.url) {
    try {
      const { searchParams } = new URL(request.url);
      const id = searchParams.get("id")?.trim();
      if (id) {
        const scheme = findSchemeFast(id);
        if (!scheme) {
          return NextResponse.json({ error: "scheme_not_found" }, { status: 404 });
        }
        return NextResponse.json({ scheme, stats });
      }

      const jurisdiction = searchParams.get("jurisdiction")?.trim().toLowerCase();
      if (jurisdiction) {
        const schemes = loadSchemesByJurisdiction(jurisdiction);
        return NextResponse.json({ schemes, stats });
      }
    } catch {
      // Malformed request URL — fall back to full payload cleanly
    }
  }

  const schemes = loadAllSchemes();
  return NextResponse.json({ schemes, redirects: SCHEME_REDIRECTS, stats });
}
