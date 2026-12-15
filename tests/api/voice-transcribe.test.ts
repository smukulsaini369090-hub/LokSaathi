import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ success: true, remaining: 50 })),
}));

vi.mock("@/lib/byok-rate-limit", () => ({
  checkByokRateLimit: vi.fn(async () => ({ success: true, remaining: 25 })),
}));

vi.mock("@/lib/gemini", () => ({
  transcribeCitizenAudio: vi.fn(),
}));

describe("POST /api/voice-transcribe (Gemini-Style Accurate Voice-to-Text)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns high-accuracy normalized transcript and scrubs spoken Aadhaar/phone PII", async () => {
    const { transcribeCitizenAudio } = await import("@/lib/gemini");
    vi.mocked(transcribeCitizenAudio).mockResolvedValueOnce({
      transcript: "पीएम किसान योजना में मेरा आधार नंबर 1234 5678 9012 है और मोबाइल 9876543210 है",
      provider: "gemini",
      used_fallback: false,
    });

    const { POST } = await import("@/app/api/voice-transcribe/route");
    const req = new NextRequest("http://localhost/api/voice-transcribe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
      body: JSON.stringify({
        audio_base64: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        mime_type: "audio/wav",
        language: "hi",
        draft_transcript: "पीएम के शाम योजना",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.transcript).toContain("पीएम किसान योजना");
    expect(body.transcript).not.toContain("1234 5678 9012");
    expect(body.transcript).not.toContain("9876543210");
    expect(body.provider).toBe("gemini");
  });

  it("falls back cleanly to scrubbed draft_transcript when audio transcription fails or times out", async () => {
    const { transcribeCitizenAudio } = await import("@/lib/gemini");
    vi.mocked(transcribeCitizenAudio).mockRejectedValueOnce(new Error("429 RESOURCE_EXHAUSTED"));

    const { POST } = await import("@/app/api/voice-transcribe/route");
    const req = new NextRequest("http://localhost/api/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        audio_base64: "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        mime_type: "audio/wav",
        language: "hi",
        draft_transcript: "LokSaathi offline kaise chalta hai",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.transcript).toBe("LokSaathi offline kaise chalta hai");
    expect(body.used_fallback).toBe(true);
  });

  it("rejects empty payload (400) and cross-origin POST (403)", async () => {
    const { POST } = await import("@/app/api/voice-transcribe/route");

    const emptyReq = new NextRequest("http://localhost/api/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: "hi" }),
    });
    expect((await POST(emptyReq)).status).toBe(400);

    const crossReq = new NextRequest("http://localhost/api/voice-transcribe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        host: "localhost",
      },
      body: JSON.stringify({ draft_transcript: "hello", language: "en" }),
    });
    expect((await POST(crossReq)).status).toBe(403);
  });

  it("isolates custom BYOK key to Gemini Audio only and never falls back to server providers on invalid/failing BYOK", async () => {
    process.env.GROQ_API_KEY = "gsk_server_only_secret";
    process.env.CLOUDFLARE_ACCOUNT_ID = "cf-acct";
    process.env.CLOUDFLARE_API_TOKEN = "cf-tok";

    const fetchMock = vi.fn();
    const originalFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      const actualGemini = await vi.importActual<typeof import("@/lib/gemini")>("@/lib/gemini");
      const res = await actualGemini.transcribeCitizenAudio({
        audioBase64: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
        mimeType: "audio/wav",
        language: "hi",
        draftTranscript: "पीएम के शाम योजना",
        customApiKey: "dummy-key-for-test",
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(res.auth_error).toBe(true);
      expect(res.used_fallback).toBe(true);
      expect(res.transcript).toBe("पीएम किसान योजना");
    } finally {
      global.fetch = originalFetch;
      delete process.env.GROQ_API_KEY;
      delete process.env.CLOUDFLARE_ACCOUNT_ID;
      delete process.env.CLOUDFLARE_API_TOKEN;
    }
  });
});
