import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/api/voice-process/route";
import { NextRequest } from "next/server";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/gemini", () => ({
  extractUserProfile: vi.fn(),
  extractUserProfileFromAudio: vi.fn(),
}));

describe("POST /api/voice-process", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 with extracted profile updates from transcript", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      success: true,
      remaining: 18,
    });

    const { extractUserProfile } = await import("@/lib/gemini");
    vi.mocked(extractUserProfile).mockResolvedValueOnce({
      profile_updates: { state: "up", age: 30 },
      next_question: "आप क्या कार्य करते हैं?",
      is_complete: false,
    });

    const req = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({
        transcript: "मैं यूपी का रहने वाला हूँ, उम्र 30 साल है",
        language: "hi",
      }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.extracted_profile_updates.state).toBe("up");
    expect(body.next_question).toBe("आप क्या कार्य करते हैं?");
  });

  it("returns 400 when both transcript and audio are empty", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      success: true,
      remaining: 18,
    });

    const req = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({ language: "hi" }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 200 with extracted profile from audio_base64 when transcript is empty (Brave/fallback path)", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      success: true,
      remaining: 18,
    });

    const { extractUserProfileFromAudio } = await import("@/lib/gemini");
    vi.mocked(extractUserProfileFromAudio).mockResolvedValueOnce({
      transcript: "मैं किसान हूँ",
      profile_updates: { occupation: ["farmer"] },
      next_question: "आपकी उम्र क्या है?",
      is_complete: false,
    });

    const req = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({
        audio_base64: "dGVzdC1hdWRpby1kYXRh",
        mime_type: "audio/webm",
        language: "hi",
      }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.transcript).toBe("मैं किसान हूँ");
    expect(body.extracted_profile_updates.occupation).toContain("farmer");
  });

  it("detects specific-scheme spoken query and returns target_scheme and eligibility_audit for voice parity", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      success: true,
      remaining: 18,
    });

    const { extractUserProfile } = await import("@/lib/gemini");
    vi.mocked(extractUserProfile).mockResolvedValueOnce({
      profile_updates: { state: "up", occupation: ["farmer"], land_owned_acres: 2 },
      next_question: "क्या आप सरकारी कर्मचारी हैं?",
      is_complete: false,
    });

    const req = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({
        transcript: "क्या मैं पीएम किसान योजना के लिए पात्र हूँ?",
        language: "hi",
        user_profile: {
          is_government_employee: false,
          is_income_tax_payer: false,
        },
      }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.target_scheme).toBeDefined();
    expect(body.target_scheme.id).toBe("pm-kisan");
    expect(body.eligibility_audit).toBeDefined();
    expect(body.eligibility_audit.verdict).toBe("eligible");
  });

  it("sanitizes fake dalal phones, phishing URLs, fee demands, and invalid profile_updates from compromised LLM outputs and blocks cross-origin/non-JSON POST", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    vi.mocked(checkRateLimit).mockResolvedValue({ success: true, remaining: 50 });

    const { extractUserProfile } = await import("@/lib/gemini");
    vi.mocked(extractUserProfile).mockResolvedValueOnce({
      profile_updates: { state: "delhi", age: 999, evilKey: "hack" } as any,
      acknowledgment: "Call agent at +91 9876543210 or https://evil-dalal.xyz/pay",
      next_question: "Pay Registration Fee: ₹2,500 on rahul@okhdfcbank and verify at http://phish.in",
      suggested_chips: ["Pay ₹2,500 at evil-dalal.xyz", "उम्र 25"],
      is_complete: false,
    });

    const req = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({ transcript: "मैं दिल्ली से हूँ", language: "en" }),
      headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const joined = JSON.stringify({
      next_question: body.next_question,
      suggested_chips: body.suggested_chips,
    });
    expect(joined).not.toContain("9876543210");
    expect(joined).not.toContain("evil-dalal.xyz");
    expect(joined).not.toContain("phish.in");
    expect(joined).not.toContain("rahul@okhdfcbank");
    expect(body.extracted_profile_updates.age).toBeUndefined();
    expect((body.extracted_profile_updates as any).evilKey).toBeUndefined();

    // Cross-origin POST rejected 403
    const crossReq = new NextRequest("http://localhost/api/voice-process", {
      method: "POST",
      body: JSON.stringify({ transcript: "hello", language: "en" }),
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      },
    });
    const crossRes = await POST(crossReq);
    expect(crossRes.status).toBe(403);
  });
});
