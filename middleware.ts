import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { checkByokRateLimit } from "@/lib/byok-rate-limit";
import { isValidByokGeminiKeyFormat } from "@/lib/ai-providers";
import { extractClientIp } from "@/lib/security";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    // Strip any client-supplied internal rate-limit bypass header before handling
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("x-loksaathi-ratelimited");

    const isReadOnlyCatalogOrHealth =
      pathname === "/api/health" ||
      (pathname === "/api/schemes" && request.method === "GET");

    if (isReadOnlyCatalogOrHealth) {
      return NextResponse.next({
        request: { headers: requestHeaders },
      });
    }

    const ip = extractClientIp(request.headers);
    const isByokCapableEndpoint =
      pathname === "/api/voice-process" ||
      pathname === "/api/voice-transcribe" ||
      pathname === "/api/doc-explain";
    const hasValidatedByokFormat =
      isByokCapableEndpoint &&
      isValidByokGeminiKeyFormat(request.headers.get("x-gemini-api-key") || undefined);

    if (hasValidatedByokFormat) {
      const byokLimit = await checkByokRateLimit(ip);
      if (!byokLimit.success) {
        return NextResponse.json(
          {
            error: "rate_limit_exceeded",
            message_hi: "थोड़ी देर बाद कोशिश करें",
            message_en: "Too many requests. Please try again shortly.",
          },
          {
            status: 429,
            headers: {
              "Retry-After": "3600",
              "X-RateLimit-Remaining": "0",
            },
          }
        );
      }

      requestHeaders.set("x-loksaathi-ratelimited", "byok");
      const response = NextResponse.next({
        request: { headers: requestHeaders },
      });
      response.headers.set("X-RateLimit-Remaining", byokLimit.remaining.toString());
      return response;
    }

    const { success, remaining } = await checkRateLimit(ip);

    if (!success) {
      return NextResponse.json(
        {
          error: "rate_limit_exceeded",
          message_hi: "थोड़ी देर बाद कोशिश करें",
          message_en: "Too many requests. Please try again shortly.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": "3600",
            "X-RateLimit-Remaining": "0",
          },
        }
      );
    }

    requestHeaders.set("x-loksaathi-ratelimited", "1");
    const response = NextResponse.next({
      request: { headers: requestHeaders },
    });
    response.headers.set("X-RateLimit-Remaining", remaining.toString());
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     * - sw.js, manifest.json, icons/, packs/ (PWA and pack assets)
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|sw.js|manifest.json|icons|packs).*)",
  ],
};
