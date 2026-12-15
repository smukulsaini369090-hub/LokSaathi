import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { matchSchemes } from "@/lib/scheme-matcher";
import { evaluateSchemeEligibility, detectTargetScheme } from "@/lib/eligibility-evaluator";
import {
  loadAllSchemes,
  loadSchemeDetailBundle,
  loadSchemesForCitizenState,
} from "@/lib/schemes-loader";
import { detectSchemeRedirect } from "@/lib/scheme-redirects";
import { auditSchemeDeeply } from "@/lib/scheme-verifier";
import { categorizeSchemesIntoTiers } from "@/lib/adaptive-questioner";
import {
  validateProfilePayload,
  sanitizeUntrustedInput,
  detectPromptInjectionAttack,
  extractClientIp,
  validateApiPostRequest,
} from "@/lib/security";
import type { Scheme } from "@/lib/scheme-types";

export async function POST(request: NextRequest) {
  const postGuard = validateApiPostRequest(request, 256_000);
  if (!postGuard.ok) {
    return NextResponse.json({ error: postGuard.error }, { status: postGuard.status });
  }

  const ip = extractClientIp(request.headers);

  // Enforce rate limit (skip if already checked in middleware)
  if (request.headers.get("x-loksaathi-ratelimited") !== "1") {
    const rateLimitResult = await checkRateLimit(ip);
    if (!rateLimitResult.success) {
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
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json_body" }, { status: 400 });
  }

  if (!body || !body.user_profile || typeof body.user_profile !== "object") {
    return NextResponse.json(
      {
        error: "missing_user_profile",
        message_hi: "उपयोगकर्ता प्रोफ़ाइल विवरण आवश्यक है",
      },
      { status: 400 }
    );
  }

  const userProfile = validateProfilePayload(body.user_profile);
  const language = body.language === "en" ? "en" : "hi";
  const targetSchemeId =
    typeof body.target_scheme_id === "string"
      ? sanitizeUntrustedInput(body.target_scheme_id, 100)
      : undefined;
  const rawQuery =
    typeof body.query === "string"
      ? body.query.slice(0, 2000)
      : typeof body.transcript === "string"
      ? body.transcript.slice(0, 2000)
      : undefined;
  const queryText = rawQuery ? sanitizeUntrustedInput(rawQuery, 1000) : undefined;
  const queryBlocked = rawQuery ? detectPromptInjectionAttack(rawQuery).blocked : false;

  const candidatePool = loadSchemesForCitizenState(userProfile.state);
  const matched_schemes = matchSchemes(userProfile, candidatePool);

  const schemeRedirect =
    queryText && !queryBlocked
      ? detectSchemeRedirect(queryText)
      : targetSchemeId
      ? detectSchemeRedirect(targetSchemeId)
      : null;

  let targetScheme: Scheme | null = null;
  let targetPool: Scheme[] = candidatePool;
  if (targetSchemeId) {
    const bundle = loadSchemeDetailBundle(targetSchemeId);
    targetScheme = bundle.scheme;
    if (bundle.candidatePool.length > 0) {
      targetPool = bundle.candidatePool;
    }
  } else if (queryText && !queryBlocked) {
    targetScheme = detectTargetScheme(queryText, candidatePool);
    if (!targetScheme) {
      const fullCatalog = loadAllSchemes();
      targetScheme = detectTargetScheme(queryText, fullCatalog);
      if (targetScheme) {
        targetPool = loadSchemeDetailBundle(targetScheme.id).candidatePool;
      }
    }
  }

  let eligibilityAudit = null;
  let deepAudit = null;
  if (targetScheme) {
    eligibilityAudit = evaluateSchemeEligibility(userProfile, targetScheme, targetPool);
    deepAudit = auditSchemeDeeply(targetScheme, userProfile, targetPool, language);
  }
  const tieredSummary = categorizeSchemesIntoTiers(userProfile, candidatePool).totals;

  // Extract unique missing fields across matched schemes (or target scheme if targeted)
  const missingFieldsSet = new Set<string>();
  if (eligibilityAudit && eligibilityAudit.verdict === "needs_more_info") {
    for (const f of eligibilityAudit.missingFields) {
      missingFieldsSet.add(f);
    }
  } else {
    for (const m of matched_schemes) {
      for (const f of m.missing_fields) {
        missingFieldsSet.add(f);
      }
    }
  }

  return NextResponse.json({
    matched_schemes,
    missing_fields: Array.from(missingFieldsSet),
    language_detected: language,
    total_matched: matched_schemes.length,
    target_scheme: targetScheme
      ? { id: targetScheme.id, scheme_code: targetScheme.scheme_code, name: targetScheme.name }
      : null,
    scheme_redirect: schemeRedirect,
    eligibility_audit: eligibilityAudit,
    deep_audit: deepAudit,
    tiered_summary: tieredSummary,
  });
}
