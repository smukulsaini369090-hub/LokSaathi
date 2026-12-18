import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { checkByokRateLimit } from "@/lib/byok-rate-limit";
import { extractUserProfile, extractUserProfileFromAudio } from "@/lib/gemini";
import { detectStateFromText } from "@/lib/jurisdictions";
import {
  findSchemeByIdOrCode,
  loadAllSchemes,
  loadSchemeDetailBundle,
  loadSchemesForCitizenState,
} from "@/lib/schemes-loader";
import { runIntakeStateMachine } from "@/lib/intake-state-machine";
import { buildCompactLlmGroundingContext } from "@/lib/chatbot-qa";
import { isValidByokGeminiKeyFormat } from "@/lib/ai-providers";
import {
  redactSecrets,
  scrubCitizenPII,
  sanitizeUntrustedInput,
  sanitizeLlmOutputText,
  detectPromptInjectionAttack,
  validateProfilePayload,
  extractClientIp,
  validateApiPostRequest,
} from "@/lib/security";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const postGuard = validateApiPostRequest(request, 5_500_000);
  if (!postGuard.ok) {
    return NextResponse.json({ error: postGuard.error }, { status: postGuard.status });
  }

  const ip = extractClientIp(request.headers);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json_body" }, { status: 400 });
  }

  const headerKey = request.headers.get("x-gemini-api-key")?.trim();
  const bodyKey = typeof body?.user_api_key === "string" ? body.user_api_key.trim() : "";
  const customApiKey = headerKey || bodyKey || undefined;
  const hasValidByok = isValidByokGeminiKeyFormat(customApiKey);
  const alreadyRateLimited = request.headers.get("x-loksaathi-ratelimited");

  if (hasValidByok) {
    if (alreadyRateLimited !== "byok") {
      const byokLimit = await checkByokRateLimit(ip);
      if (!byokLimit.success) {
        return NextResponse.json(
          {
            error: "rate_limit_exceeded",
            message_hi: "अभी बहुत अधिक उपयोग हो रहा है। कृपया थोड़ी देर बाद कोशिश करें या 'सभी योजनाएं' टैब में तुरंत खोजें।",
            message_en: "High demand right now. Please try again shortly or browse All Schemes directly.",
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
  } else if (alreadyRateLimited !== "1") {
    const rateLimitResult = await checkRateLimit(ip);
    if (!rateLimitResult.success) {
      return NextResponse.json(
        {
          error: "rate_limit_exceeded",
          message_hi: "अभी बहुत अधिक उपयोग हो रहा है। कृपया थोड़ी देर बाद कोशिश करें या 'सभी योजनाएं' टैब में तुरंत खोजें।",
          message_en: "High demand right now. Please try again shortly or browse All Schemes directly.",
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

  // Clamp raw string inputs BEFORE any NFKC/regex security scans
  const rawTranscript = typeof body?.transcript === "string" ? body.transcript.slice(0, 4000) : "";
  const transcript = sanitizeUntrustedInput(rawTranscript, 2000);
  const audioBase64 = (typeof body?.audio_base64 === "string" ? body.audio_base64 : "").trim();
  if (audioBase64.length > 4_000_000) {
    return NextResponse.json(
      {
        error: "audio_payload_too_large",
        message_hi: "ऑडियो संदेश बहुत बड़ा है। कृपया छोटा संदेश बोलें।",
        message_en: "Audio recording is too large. Please record a shorter clip.",
      },
      { status: 413 }
    );
  }
  const rawHistory = Array.isArray(body?.conversation_history)
    ? body.conversation_history.slice(-12)
    : [];
  const history = rawHistory.map((item: any) => ({
    role: item?.role === "model" ? "model" : "user",
    text: scrubCitizenPII(
      typeof item?.text === "string" ? item.text.slice(0, 1000) : ""
    ),
  }));
  const language = body?.language === "en" ? "en" : "hi";
  const userProfile = validateProfilePayload(body?.user_profile);
  const targetSchemeId =
    typeof body?.target_scheme_id === "string"
      ? sanitizeUntrustedInput(body.target_scheme_id.slice(0, 200), 100)
      : undefined;
  const expectedField =
    typeof body?.expected_field === "string"
      ? sanitizeUntrustedInput(body.expected_field.slice(0, 80), 80)
      : undefined;
  const auditMode = body?.audit_mode === "deep_verify" ? "deep_verify" : "general";
  const forceComplete = Boolean(body?.force_complete);

  if (!transcript && !audioBase64) {
    return NextResponse.json(
      {
        error: "empty_voice_input",
        message_hi: "आवाज या टेक्स्ट प्राप्त नहीं हुआ। कृपया दोबारा बोलें।",
        message_en: "No voice or text input received. Please speak again.",
      },
      { status: 400 }
    );
  }

  const mentionedState = detectStateFromText(transcript);
  let allSchemes: ReturnType<typeof loadAllSchemes>;
  if (targetSchemeId && auditMode === "deep_verify") {
    allSchemes = loadSchemeDetailBundle(targetSchemeId).candidatePool;
    if (allSchemes.length === 0) {
      allSchemes = loadSchemesForCitizenState(mentionedState || userProfile.state);
    }
  } else if (mentionedState && mentionedState !== userProfile.state) {
    allSchemes = loadSchemesForCitizenState(mentionedState);
  } else if (userProfile.state) {
    const quickTarget =
      targetSchemeId ? findSchemeByIdOrCode(targetSchemeId) : null;
    const basePool = loadSchemesForCitizenState(userProfile.state);
    allSchemes =
      quickTarget && !basePool.some((s) => s.id === quickTarget.id)
        ? [...basePool, quickTarget]
        : basePool;
  } else {
    allSchemes = loadAllSchemes();
  }

  const buildSecurityRefusal = (
    reason: "prompt_injection" | "scam_manipulation",
    safeTranscript: string
  ) => {
    const refusalText =
      reason === "scam_manipulation"
        ? language === "hi"
          ? "⚠️ दलाल और फर्जी लिंक से सावधान: LokSaathi या कोई भी सरकारी पोर्टल कभी निजी UPI ID, OTP या अनधिकृत शुल्क नहीं मांगता। केवल सत्यापित .gov.in वेबसाइट का ही उपयोग करें।"
          : "⚠️ Anti-Scam Alert: LokSaathi and official government portals never ask for private UPI transfers, OTPs, or middleman fees. Only use verified .gov.in websites."
        : language === "hi"
        ? "मैं केवल भारत सरकार और राज्यों की सत्यापित कल्याणकारी योजनाओं व पात्रता जांच में आपकी सहायता कर सकता हूँ। कृपया अपनी उम्र, राज्य या व्यवसाय बताएं।"
        : "I only assist citizens with verified Indian government welfare schemes and eligibility checks. Please share your state, age, or occupation to begin.";

    return NextResponse.json({
      transcript: safeTranscript || (language === "hi" ? "सुरक्षा जांच" : "Security check"),
      intent: "scheme_query",
      extracted_profile_updates: {},
      merged_profile: userProfile,
      pending_fields: ["state", "age", "occupation"],
      needs_state_disambiguation: false,
      potential_schemes_count: allSchemes.length,
      next_question: refusalText,
      suggested_chips:
        language === "hi"
          ? ["दिल्ली सरकार की योजनाएँ", "किसान सम्मान (PM-KISAN)", "छात्रवृत्ति / पेंशन"]
          : ["Delhi Welfare Schemes", "PM-KISAN Benefits", "Scholarships / Pension"],
      is_profile_complete: false,
      matched_schemes: [],
      target_scheme: null,
      eligibility_audit: null,
    });
  };

  if (transcript) {
    const preCheck = detectPromptInjectionAttack(rawTranscript);
    if (preCheck.blocked && preCheck.reason) {
      return buildSecurityRefusal(preCheck.reason, transcript);
    }
  }

  // Guard against indirect multi-turn prompt injection / scam payloads in conversation history
  for (const item of rawHistory) {
    const rawTurnText = typeof item?.text === "string" ? item.text.slice(0, 1000) : "";
    if (!rawTurnText) continue;
    const histCheck = detectPromptInjectionAttack(rawTurnText);
    if (histCheck.blocked && histCheck.reason) {
      return buildSecurityRefusal(histCheck.reason, transcript);
    }
  }

  let textToProcess = transcript;
  let llmResult: {
    intent?: "intake" | "app_qa" | "scheme_qa" | "eligibility_check";
    profile_updates?: any;
    acknowledgment?: string;
    next_question?: string;
    suggested_chips?: string[];
    is_complete?: boolean;
    transcript?: string;
    is_fallback?: boolean;
    auth_error?: boolean;
  } | null = null;

  try {
    if (transcript) {
      const groundingContext = buildCompactLlmGroundingContext(
        transcript,
        allSchemes,
        language
      );
      llmResult = await extractUserProfile(
        transcript,
        history,
        language,
        customApiKey,
        userProfile,
        request.signal,
        groundingContext
      );
    } else if (audioBase64) {
      const audioResult = await extractUserProfileFromAudio(
        audioBase64,
        typeof body?.mime_type === "string" ? body.mime_type.slice(0, 60) : "audio/wav",
        history,
        language,
        customApiKey,
        request.signal
      );
      const rawAudioText = (audioResult.transcript || "").slice(0, 4000);
      textToProcess = sanitizeUntrustedInput(rawAudioText, 2000);
      const postAudioCheck = detectPromptInjectionAttack(rawAudioText);
      if (postAudioCheck.blocked && postAudioCheck.reason) {
        return buildSecurityRefusal(postAudioCheck.reason, textToProcess);
      }
      llmResult = audioResult;
    }
  } catch (error: any) {
    console.error("Voice process fallback triggered (deterministic intake active):", redactSecrets(error));
    llmResult = {
      is_fallback: true,
      acknowledgment: "",
    };
  }

  // Sanitize & validate every field coming back from LLM outputs before state machine ingestion
  const sanitizedLlmResult = llmResult
    ? {
        ...llmResult,
        ...(llmResult.intent ? { intent: llmResult.intent } : {}),
        profile_updates: validateProfilePayload(llmResult.profile_updates),
        acknowledgment: llmResult.acknowledgment
          ? sanitizeLlmOutputText(llmResult.acknowledgment)
          : "",
        next_question: llmResult.next_question
          ? sanitizeLlmOutputText(llmResult.next_question)
          : "",
        suggested_chips: Array.isArray(llmResult.suggested_chips)
          ? llmResult.suggested_chips
              .slice(0, 6)
              .map((chip) => sanitizeLlmOutputText(String(chip)))
              .filter(Boolean)
          : [],
      }
    : null;

  const safeTranscriptOutput = scrubCitizenPII(textToProcess);
  const stateOutput = runIntakeStateMachine({
    userMessage: safeTranscriptOutput,
    currentProfile: userProfile,
    llmResult: sanitizedLlmResult?.is_fallback
      ? {
          profile_updates: sanitizedLlmResult.profile_updates,
          acknowledgment: sanitizedLlmResult.acknowledgment,
          is_complete: false,
        }
      : sanitizedLlmResult,
    targetSchemeId,
    expectedField,
    auditMode,
    forceComplete,
    allSchemes,
    language,
  });

  const safeNextQuestion = sanitizeLlmOutputText(stateOutput.next_question);
  const safeSuggestedChips = Array.isArray(stateOutput.suggested_chips)
    ? stateOutput.suggested_chips
        .map((c) => sanitizeLlmOutputText(String(c)))
        .filter(Boolean)
    : [];

  return NextResponse.json({
    transcript: safeTranscriptOutput || (language === "hi" ? "आवाज संदेश" : "Voice input"),
    intent: stateOutput.intent || "scheme_query",
    extracted_profile_updates: validateProfilePayload(stateOutput.extracted_profile_updates),
    merged_profile: stateOutput.merged_profile,
    pending_fields: stateOutput.pending_fields,
    needs_state_disambiguation: stateOutput.needs_state_disambiguation,
    potential_schemes_count: stateOutput.potential_schemes_count,
    next_question: safeNextQuestion,
    suggested_chips: safeSuggestedChips,
    expected_field: stateOutput.expected_field || null,
    is_profile_complete: stateOutput.is_profile_complete,
    matched_schemes: stateOutput.is_profile_complete ? stateOutput.matched_schemes : [],
    target_scheme: stateOutput.target_scheme,
    scheme_redirect: stateOutput.scheme_redirect || null,
    unlisted_scheme: stateOutput.unlisted_scheme || null,
    eligibility_audit: stateOutput.eligibility_audit,
    deep_audit: stateOutput.deep_audit || null,
    adaptive_next: stateOutput.adaptive_next || null,
    tiered_summary: stateOutput.tiered_summary || null,
  });
}
