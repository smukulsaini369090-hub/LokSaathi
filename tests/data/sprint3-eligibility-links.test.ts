import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect } from "vitest";
import { loadAllSchemes, findSchemeByIdOrCode } from "@/lib/schemes-loader";
import { evaluateSchemeEligibility } from "@/lib/eligibility-evaluator";
import { getDocumentGuide } from "@/lib/document-guides";
import { TOTAL_SCHEMES } from "@/lib/catalog-meta";
import type { Scheme } from "@/lib/scheme-types";

describe("Sprint 3: Scheme Eligibility Accuracy, Evaluator Guard & Official Portal Integrity", () => {
  it("populates machine-checkable eligibility rules across all indexed schemes (zero empty-rule schemes)", () => {
    const all = loadAllSchemes();
    expect(all.length).toBeGreaterThanOrEqual(519);
    expect(all.length).toBe(TOTAL_SCHEMES);

    const emptyRuleSchemes = all.filter(
      (s) =>
        (s.eligibility?.must_match_all?.length ?? 0) === 0 &&
        (s.eligibility?.must_match_none?.length ?? 0) === 0
    );
    expect(emptyRuleSchemes.map((s) => s.scheme_code)).toEqual([]);
  });

  it("correctly disqualifies demographics for maternity, pediatric, women-only, and ST schemes (IN-018, IN-024, IN-032, IN-079)", () => {
    const all = loadAllSchemes();
    const seniorMaleProfile = {
      age: 70,
      gender: "male" as const,
      category: "general" as const,
      occupation: ["retired"],
      annual_income_inr: 150000,
      state: "delhi" as const,
      is_government_employee: false,
      is_income_tax_payer: false,
    };

    const jsy = findSchemeByIdOrCode("IN-018", all)!;
    const rbsk = findSchemeByIdOrCode("IN-024", all)!;
    const missionShakti = findSchemeByIdOrCode("IN-032", all)!;
    const pmJanman = findSchemeByIdOrCode("IN-079", all)!;

    expect(evaluateSchemeEligibility(seniorMaleProfile, jsy, all).verdict).toBe("not_eligible");
    expect(evaluateSchemeEligibility(seniorMaleProfile, rbsk, all).verdict).toBe("not_eligible");
    expect(evaluateSchemeEligibility(seniorMaleProfile, missionShakti, all).verdict).toBe("not_eligible");
    expect(evaluateSchemeEligibility(seniorMaleProfile, pmJanman, all).verdict).toBe("not_eligible");
  });

  it("evaluateSchemeEligibility NEVER false-passes 'eligible' when a scheme has zero statutory rules", () => {
    const emptyRuleScheme: Scheme = {
      id: "unencoded-central-test",
      name: { hi: "परीक्षण योजना", en: "Test Scheme" },
      last_verified: "2026-11-28",
      source_url: "https://india.gov.in",
      apply_url: "https://india.gov.in",
      eligibility: { must_match_all: [], must_match_none: [] },
      benefit: { summary_hi: "लाभ", summary_en: "Benefit" },
      documents_required: ["आधार कार्ड"],
      confidence: "verified",
    };

    const result = evaluateSchemeEligibility(
      { age: 30, gender: "male", state: "delhi" },
      emptyRuleScheme,
      [emptyRuleScheme]
    );
    expect(result.verdict).toBe("needs_more_info");
    expect(result.verdict).not.toBe("eligible");
    expect(result.summary_hi).not.toContain("()");
  });

  it("replaces non-existent bhulekh.gov.in central land URL and enforces non-zero exit code in scripts/check-scheme-links.mjs", () => {
    const centralLandGuide = getDocumentGuide("भूमि के दस्तावेज", "central");
    expect(centralLandGuide.portal_url).not.toContain("bhulekh.gov.in");
    expect(centralLandGuide.portal_url).toMatch(/^https:\/\//);

    const scriptSrc = readFileSync(join(process.cwd(), "scripts/check-scheme-links.mjs"), "utf-8");
    expect(scriptSrc).toContain("process.exitCode");
  });
});
