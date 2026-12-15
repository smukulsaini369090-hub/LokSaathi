import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "fake-indexeddb/auto";
import { LanguageProvider } from "@/components/LanguageContext";
import SchemesPage from "@/app/schemes/page";
import { resetClientPacksCache } from "@/lib/client-packs";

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

describe("SchemesPage Lazy Pack Catalog Loading (/schemes)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetClientPacksCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("defers pack loading on initial Assistant mount and loads ONLY manifest + Central (or Selected State + Central) when Catalog opens", async () => {
    const manifest = {
      version: 1,
      totalSchemes: 519,
      lookupSlugs: { file: "lookup-slugs.1111aaaa.json", hash: "1111aaaa", count: 1, rawBytes: 40, gzipBytes: 30 },
      packs: {
        central: { file: "central.aaaa1111.json", count: 1, hash: "aaaa1111", rawBytes: 100, gzipBytes: 80 },
        delhi: { file: "delhi.bbbb2222.json", count: 1, hash: "bbbb2222", rawBytes: 100, gzipBytes: 80 },
      },
    };

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr === "/packs/manifest.json") {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (urlStr === "/packs/central.aaaa1111.json") {
        return new Response(
          JSON.stringify([
            {
              id: "pm-kisan",
              scheme_code: "IN-041",
              jurisdiction: "central",
              name: { hi: "पीएम-किसान योजना", en: "PM-KISAN Scheme" },
              last_verified: "2026-11-24",
              source_url: "https://pmkisan.gov.in",
              apply_url: "https://pmkisan.gov.in",
              eligibility: { must_match_all: [], must_match_none: [] },
              benefit: { summary_hi: "₹6,000 प्रति वर्ष", summary_en: "₹6,000 per year" },
              documents_required: ["आधार कार्ड"],
              confidence: "verified",
            },
          ]),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    // Mount in default Assistant tab MUST NOT eagerly pull packs or 2MB /api/schemes JSON
    expect(screen.getByRole("button", { name: /माइक|बोलें|mic|speak/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/schemes"));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/packs/"));

    // Switching to All Schemes (Catalog) tab loads ONLY manifest + central pack
    const catalogTab = screen.getByRole("button", { name: /सभी योजनाएं|All Schemes/i });
    fireEvent.click(catalogTab);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/packs/manifest.json", expect.any(Object));
      expect(fetchMock).toHaveBeenCalledWith("/packs/central.aaaa1111.json");
    });
    expect(fetchMock).not.toHaveBeenCalledWith("/packs/delhi.bbbb2222.json");
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/schemes"));
    expect(await screen.findByText(/पीएम-किसान योजना|PM-KISAN Scheme/i)).toBeInTheDocument();
  });
});
