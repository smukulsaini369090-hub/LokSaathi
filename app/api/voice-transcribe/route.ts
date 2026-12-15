import { NextRequest, NextResponse } from "next/server";
import { isValidByokGeminiKeyFormat } from "@/lib/ai-providers";
import { checkByokRateLimit } from "@/lib/byok-rate-limit";
import { transcribeCitizenAudio } from "@/lib/gemini";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  extractClientIp,
  redactSecrets,
  sanitizeUntrustedInput,
  scrubCitizenPII,
  validateApiPostRequest,
} from "@/lib/security";

export const maxDuration = 30;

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
            message_hi: "अभी बहुत अधिक उपयोग हो रहा है। कृपया थोड़ी देर बाद कोशिश करें।",
            message_en: "High demand right now. Please try again shortly.",
          },
          { status: 429, headers: { "Retry-After": "3600", "X-RateLimit-Remaining": "0" } }
        );
      }
    }
  } else if (alreadyRateLimited !== "1") {
    const rateLimitResult = await checkRateLimit(ip);
    if (!rateLimitResult.success) {
      return NextResponse.json(
        {
          error: "rate_limit_exceeded",
          message_hi: "अभी बहुत अधिक उपयोग हो रहा है। कृपया थोड़ी देर बाद कोशिश करें।",
          message_en: "High demand right now. Please try again shortly.",
        },
        { status: 429, headers: { "Retry-After": "3600", "X-RateLimit-Remaining": "0" } }
      );
    }
  }

  const language = body?.language === "en" ? "en" : "hi";
  const audioBase64 = (typeof body?.audio_base64 === "string" ? body.audio_base64 : "").trim();
  if (audioBase64.length > 4_000_000) {
    return NextResponse.json(
      {
        error: "audio_payload_too_large",
        message_hi: "ऑडियो रिकॉर्डिंग बहुत बड़ी है। कृपया छोटा संदेश बोलें।",
        message_en: "Audio clip is too large. Please record a shorter phrase.",
      },
      { status: 413 }
    );
  }

  const rawDraft =
    typeof body?.draft_transcript === "string" ? body.draft_transcript.slice(0, 2000) : "";
  const safeDraft = scrubCitizenPII(sanitizeUntrustedInput(rawDraft, 2000));
  const mimeType =
    typeof body?.mime_type === "string" ? body.mime_type.slice(0, 60) : "audio/wav";

  if (!audioBase64 && !safeDraft) {
    return NextResponse.json(
      {
        error: "empty_audio_input",
        message_hi: "आवाज़ प्राप्त नहीं हुई। कृपया दोबारा बोलें।",
        message_en: "No audio input received. Please speak again.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await transcribeCitizenAudio({
      audioBase64,
      mimeType,
      language,
      draftTranscript: safeDraft,
      customApiKey,
      signal: request.signal,
    });

    const finalText = scrubCitizenPII(sanitizeUntrustedInput(result.transcript || safeDraft, 2000));
    return NextResponse.json({
      transcript: finalText,
      provider: result.provider,
      used_fallback: Boolean(result.used_fallback),
      ...(result.auth_error ? { auth_error: true } : {}),
    });
  } catch (err: unknown) {
    console.warn("Voice transcribe fell back cleanly to browser draft:", redactSecrets(err));
    return NextResponse.json({
      transcript: safeDraft,
      provider: "draft",
      used_fallback: true,
    });
  }
}
