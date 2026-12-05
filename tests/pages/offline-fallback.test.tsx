import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import { LanguageProvider } from "@/components/LanguageContext";
import { saveScheme, clearAllSchemes } from "@/lib/offline";
import type { SchemeMatch } from "@/lib/scheme-matcher";
import OfflinePage from "@/app/offline/page";

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: vi.fn(),
    stop: vi.fn(),
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

const savedSampleMatch: SchemeMatch = {
  scheme: {
    id: "pm-kisan",
    scheme_code: "IN-001",
    name: {
      hi: "प्रधानमंत्री किसान सम्मान निधि",
      en: "PM Kisan Samman Nidhi",
    },
    last_verified: "2026-11-24",
    source_url: "https://pmkisan.gov.in",
    apply_url: "https://pmkisan.gov.in",
    eligibility: { must_match_all: [], must_match_none: [] },
    benefit: {
      summary_hi: "₹6,000 प्रति वर्ष तीन किस्तों में",
      summary_en: "₹6,000 per year in 3 installments",
    },
    documents_required: ["आधार कार्ड"],
    confidence: "verified",
  },
  match_confidence: "high",
  match_reason_hi: "सहेजा गया",
  match_reason_en: "Saved",
  missing_fields: [],
};

describe("Offline Scheme Detail & Recovery Fallback (/offline & /schemes/[id]/error)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await clearAllSchemes();
    window.history.pushState({}, "", "/offline");
  });

  it("renders saved scheme guidance directly from IndexedDB (loksaathi-db) when offline on /schemes/[id]", async () => {
    await saveScheme(savedSampleMatch);
    window.history.pushState({}, "", "/schemes/pm-kisan");

    render(
      <LanguageProvider>
        <OfflinePage />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /प्रधानमंत्री किसान सम्मान निधि/ })
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/₹6,000 प्रति वर्ष/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /सहेजी गई योजनाएं|Saved Schemes/i })).toHaveAttribute(
      "href",
      "/saved"
    );
    expect(screen.getByRole("link", { name: /सभी योजनाएं|Browse Schemes/i })).toHaveAttribute(
      "href",
      "/schemes"
    );
  });

  it("renders calm bilingual offline recovery card linking /saved and /schemes when target scheme is not saved locally", async () => {
    window.history.pushState({}, "", "/schemes/unsaved-scheme-999");

    render(
      <LanguageProvider>
        <OfflinePage />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/आप अभी ऑफ़लाइन हैं|currently offline/i)).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /सहेजी गई योजनाएं|View Saved Schemes/i })).toHaveAttribute(
      "href",
      "/saved"
    );
    expect(screen.getByRole("link", { name: /सभी योजनाएं|Browse Schemes/i })).toHaveAttribute(
      "href",
      "/schemes"
    );
  });

  it("app/schemes/[id]/error.tsx recovers saved schemes offline or offers calm /saved and /schemes links", async () => {
    await saveScheme(savedSampleMatch);
    window.history.pushState({}, "", "/schemes/pm-kisan");

    const SchemeDetailError = (await import("@/app/schemes/[id]/error")).default;
    const errSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <LanguageProvider>
        <SchemeDetailError error={new Error("Failed to fetch RSC payload")} reset={vi.fn()} />
      </LanguageProvider>
    );
    errSpy.mockRestore();

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /प्रधानमंत्री किसान सम्मान निधि/ })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /सहेजी गई योजनाएं|Saved Schemes/i })).toHaveAttribute(
      "href",
      "/saved"
    );
    expect(screen.getByRole("link", { name: /सभी योजनाएं|Browse Schemes/i })).toHaveAttribute(
      "href",
      "/schemes"
    );
  });
});
