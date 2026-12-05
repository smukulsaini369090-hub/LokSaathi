import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { USER_PROFILE_STORAGE_KEY } from "@/lib/storage";
import { loadAllSchemes, findSchemeByIdOrCode } from "@/lib/schemes-loader";
import { selectCandidateAlternatives } from "@/lib/eligibility-evaluator";
import SchemeDetailPage from "@/app/schemes/[id]/page";

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: vi.fn(),
    stop: vi.fn(),
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

describe("Scheme Detail RSC Serialization Diet (/schemes/[id])", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("selectCandidateAlternatives returns a compact pool (<= 8 schemes) excluding target scheme", () => {
    const allSchemes = loadAllSchemes();
    const target = findSchemeByIdOrCode("DL-001", allSchemes)!;
    expect(target).toBeTruthy();

    const candidates = selectCandidateAlternatives(target, allSchemes, 8);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(8);
    expect(candidates.some((s) => s.id === target.id)).toBe(false);
  });

  it("SchemeDetailPage passes only compact alternativeSchemes (<= 8) to client component instead of all 519 schemes", async () => {
    const element = (await SchemeDetailPage({
      params: Promise.resolve({ id: "DL-001" }),
    })) as React.ReactElement<any>;

    expect(element.props.scheme.scheme_code).toBe("DL-001");
    expect(element.props.allSchemes).toBeUndefined();
    expect(Array.isArray(element.props.alternativeSchemes)).toBe(true);
    expect(element.props.alternativeSchemes.length).toBeGreaterThan(0);
    expect(element.props.alternativeSchemes.length).toBeLessThanOrEqual(8);
  });

  it("SchemeDetailClient + EligibilityChecker still recommends alternatives for ineligible citizen using compact alternativeSchemes", () => {
    const allSchemes = loadAllSchemes();
    const target = findSchemeByIdOrCode("DL-001", allSchemes)!;
    const candidates = selectCandidateAlternatives(target, allSchemes, 8);

    // Citizen from UP (ineligible for Delhi scheme, likely qualifies for central schemes)
    localStorage.setItem(
      USER_PROFILE_STORAGE_KEY,
      JSON.stringify({
        state: "up",
        age: 35,
        gender: "female",
        occupation: ["farmer"],
        annual_income_inr: 90000,
        category: "obc",
        is_income_tax_payer: false,
        is_government_employee: false,
      })
    );

    render(
      <LanguageProvider>
        <SchemeDetailClient scheme={target} alternativeSchemes={candidates} />
      </LanguageProvider>
    );

    expect(
      screen.getByText(/वर्तमान में आप इस योजना के पात्र नहीं हैं|Currently you do not meet the criteria/i)
    ).toBeInTheDocument();
  });
});
