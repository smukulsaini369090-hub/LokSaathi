import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "fake-indexeddb/auto";
import { LanguageProvider } from "@/components/LanguageContext";
import SchemesPage from "@/app/schemes/page";

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: vi.fn(),
    stop: vi.fn(),
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => ({
    isRecording: false,
    isSupported: false,
    error: null,
    audioBlob: null,
    mimeType: "audio/webm",
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    clearAudio: vi.fn(),
  }),
}));

describe("SchemesPage Lazy Catalog Loading (/schemes)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("defers GET /api/schemes on initial Assistant mount and loads catalog only when Catalog tab is opened", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/api/schemes")) {
        return {
          ok: true,
          json: async () => ({
            schemes: [
              {
                id: "pm-kisan",
                scheme_code: "IN-001",
                name: { hi: "पीएम-किसान योजना", en: "PM-KISAN Scheme" },
                last_verified: "2026-11-24",
                source_url: "https://pmkisan.gov.in",
                apply_url: "https://pmkisan.gov.in",
                eligibility: { must_match_all: [], must_match_none: [] },
                benefit: { summary_hi: "₹6,000 प्रति वर्ष", summary_en: "₹6,000 per year" },
                documents_required: ["आधार कार्ड"],
                confidence: "verified",
              },
            ],
          }),
        } as Response;
      }
      return { ok: false, status: 500, json: async () => ({}) } as Response;
    });
    global.fetch = fetchMock as any;

    render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    // Mount in default Assistant tab MUST NOT eagerly pull 2MB /api/schemes JSON
    expect(screen.getByRole("button", { name: /माइक|बोलें|mic|speak/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/schemes"));

    // Switching to All Schemes (Catalog) tab triggers lazy load and renders results
    const catalogTab = screen.getByRole("button", { name: /सभी योजनाएं|All Schemes/i });
    fireEvent.click(catalogTab);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/schemes");
    });
    expect(await screen.findByText(/पीएम-किसान योजना|PM-KISAN Scheme/i)).toBeInTheDocument();
  });
});
