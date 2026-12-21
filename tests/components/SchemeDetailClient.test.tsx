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

  it("localizes central state badge, category, department, domicile, income cap (without [VERIFY LATEST NOTIFICATION]), and facilitation center in Hindi", () => {
    localStorage.setItem("loksaathi_lang", "hi");
    const centralScheme: Scheme = {
      ...mockScheme,
      id: "IN-D5-LOC",
      jurisdiction: "central",
      state: "central",
      category: "Agriculture & Animal Husbandry",
      department: "Dept of Agriculture & Farmers Welfare",
      eligibility_criteria: {
        domicile_ncr_rule:
          "All India (Central scheme applicable across Delhi NCT, Haryana, UP, Punjab, and all states/UTs subject to scheme criteria).",
        age_range: "18+",
        income_cap: "Up to ₹8,00,000/year [VERIFY LATEST NOTIFICATION]",
        category_rules: "Small and marginal farmers",
        academic_or_work_rules: "Active farmer",
        exclusions: "Income tax payers",
      },
      application_steps: {
        online: "Apply on portal",
        offline: "Visit CSC",
        facilitation_center: "CSC Common Service Centre / myScheme (myscheme.gov.in) / UMANG",
      },
    };

    const { container } = render(
      <LanguageProvider>
        <SchemeDetailClient scheme={centralScheme} allSchemes={[centralScheme]} />
      </LanguageProvider>
    );

    expect(screen.getByText(/🇮🇳 केंद्र सरकार/)).toBeInTheDocument();
    expect(screen.getByText(/कृषि व पशुपालन/)).toBeInTheDocument();
    expect(container.textContent).not.toContain("[VERIFY LATEST NOTIFICATION]");
    expect(container.textContent).toContain("कृषि एवं किसान कल्याण विभाग");
    expect(container.textContent).toContain("संपूर्ण भारत");
    expect(container.textContent).toContain("कॉमन सर्विस सेंटर");
    expect(container.textContent).toContain("सालाना ₹8,00,000 तक");
  });
});
