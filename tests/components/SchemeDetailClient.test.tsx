import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { LanguageProvider } from "@/components/LanguageContext";
import type { Scheme } from "@/lib/scheme-types";

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: vi.fn(),
    stop: vi.fn(),
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

const mockScheme: Scheme = {
  id: "pm-kisan",
  scheme_code: "IN-001",
  name: {
    hi: "प्रधानमंत्री किसान सम्मान निधि",
    en: "PM Kisan Samman Nidhi",
  },
  last_verified: "2026-11-24",
  source_url: "https://pmkisan.gov.in",
  apply_url: "https://pmkisan.gov.in",
  eligibility: {
    must_match_all: [],
    must_match_none: [],
  },
  benefit: {
    summary_hi: "₹6,000 प्रति वर्ष",
    summary_en: "₹6,000 per year",
  },
  documents_required: ["आधार कार्ड"],
  confidence: "verified",
};

describe("SchemeDetailClient Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("enforces >=44px elderly-friendly tap targets on back navigation, Listen button, and Eligibility anchor", () => {
    render(
      <LanguageProvider>
        <SchemeDetailClient scheme={mockScheme} allSchemes={[mockScheme]} />
      </LanguageProvider>
    );

    const backLink = screen.getByRole("link", { name: /योजना सूची पर वापस जाएं|Back to schemes/i });
    const listenBtn = screen.getByRole("button", { name: /योजना सुनें|Listen to scheme/i });
    const eligibleLink = screen.getByRole("link", { name: /क्या मैं पात्र हूँ\?|Am I Eligible\?/i });

    expect(backLink.className).toContain("min-h-[44px]");
    expect(listenBtn.className).toContain("min-h-[44px]");
    expect(eligibleLink.className).toContain("min-h-[44px]");
  });

  it("does not expose raw [VERIFY LATEST NOTIFICATION] internal tag in user-facing banner", () => {
    render(
      <LanguageProvider>
        <SchemeDetailClient
          scheme={{ ...mockScheme, verification_status: "verify_latest_notification" }}
          allSchemes={[mockScheme]}
        />
      </LanguageProvider>
    );

    expect(screen.getByText(/नवीनतम अधिसूचना सत्यापित करें/i)).toBeInTheDocument();
    expect(document.body.textContent || "").not.toContain("[VERIFY LATEST NOTIFICATION]");
  });
});
