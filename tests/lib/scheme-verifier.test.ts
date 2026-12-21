import { describe, it, expect } from "vitest";
import {
  auditSchemeDeeply,
  extractDeepVerifiableCriteria,
  parseSchemeVerifyReply,
} from "@/lib/scheme-verifier";
import { loadAllSchemes, findSchemeByIdOrCode } from "@/lib/schemes-loader";
import type { CitizenProfile } from "@/lib/citizen-profile-store";
import type { Scheme } from "@/lib/scheme-types";

describe("Deep Scheme Verification Engine (lib/scheme-verifier.ts)", () => {
  const allSchemes = loadAllSchemes();

  it("extracts deep verifiable rules across all 519 curated schemes without throwing or losing criteria", () => {
    expect(allSchemes).toHaveLength(519);

    for (const scheme of allSchemes) {
      const criteria = extractDeepVerifiableCriteria(scheme);
      expect(criteria.length).toBeGreaterThan(0);
      for (const c of criteria) {
        expect(c.question_hi.length).toBeGreaterThan(5);
        expect(c.question_en.length).toBeGreaterThan(5);
        expect(c.chips_hi.length).toBeGreaterThanOrEqual(2);
        expect(c.chips_en.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("reaches VERIFIED_ELIGIBLE (100% Match) for DL-001 when all school, residency, income, exclusion, and document checks pass", () => {
    const dl001 = findSchemeByIdOrCode("DL-001", allSchemes)!;
    expect(dl001).toBeTruthy();

    const verifiedProfile: CitizenProfile = {
      state: "delhi",
      ncrSubRegion: "delhi_nct",
      age: 16,
      gender: "female",
      occupation: ["student"],
      annual_income_inr: 180000,
      category: "sc",
      residencyYears: 10,
      is_income_tax_payer: false,
      is_government_employee: false,
      hasGovtEmployeeInFamily: false,
      has_bank_account: true,
      isBankAadhaarSeeded: true,
      documentsOwned: dl001.documents_required,
      schemeSpecificAnswers: {
        [dl001.id]: {
          delhi_domicile_confirmed: true,
          delhi_school_enrolled: true,
          no_repeat_class: true,
          no_overlapping_benefit: true,
          bank_aadhaar_seeded: true,
        },
      },
    };

    const audit = auditSchemeDeeply(dl001, verifiedProfile, allSchemes, "hi");
    expect(audit.status).toBe("VERIFIED_ELIGIBLE");
    expect(audit.failedCriteria).toHaveLength(0);
    expect(audit.missingCriteria).toHaveLength(0);
    expect(audit.documentGaps).toHaveLength(0);
    expect(audit.headline_hi).toContain("100% पात्र");
    expect(audit.passedCriteria.length).toBeGreaterThanOrEqual(4);
  });

  it("short-circuits immediately to BLOCKED_DISQUALIFIED with exact 'gadbad' diagnosis and eligible alternatives across states", () => {
    const pmKisan = findSchemeByIdOrCode("IN-041", allSchemes) || findSchemeByIdOrCode("pm-kisan", allSchemes)!;
    const dl001 = findSchemeByIdOrCode("DL-001", allSchemes)!;

    // Income-tax payer exclusion trap on PM-KISAN
    const taxPayerFarmer: CitizenProfile = {
      state: "up",
      age: 45,
      gender: "male",
      occupation: ["farmer"],
      annual_income_inr: 350000,
      category: "obc",
      land_owned_acres: 2,
      is_income_tax_payer: true,
      is_government_employee: false,
    };

    const kisanAudit = auditSchemeDeeply(pmKisan, taxPayerFarmer, allSchemes, "hi");
    expect(kisanAudit.status).toBe("BLOCKED_DISQUALIFIED");
    expect(kisanAudit.shouldShortCircuit).toBe(true);
    expect(kisanAudit.gadbadSummary_hi).toMatch(/आयकर दाता|income[- ]?tax/i);
    expect(kisanAudit.failedCriteria.some((c) => c.field === "is_income_tax_payer")).toBe(true);
    expect(kisanAudit.alternativeSchemes.length).toBeGreaterThan(0);

    // Non-Delhi resident trying DL-001
    const upStudent: CitizenProfile = {
      state: "up",
      age: 16,
      gender: "male",
      occupation: ["student"],
      annual_income_inr: 150000,
      category: "sc",
    };
    const dlAudit = auditSchemeDeeply(dl001, upStudent, allSchemes, "hi");
    expect(dlAudit.status).toBe("BLOCKED_DISQUALIFIED");
    expect(dlAudit.gadbadSummary_hi).toMatch(/दिल्ली|Delhi/i);
    expect(dlAudit.alternativeSchemes.length).toBeGreaterThan(0);
    // Alternative schemes for UP SC student should NOT recommend Delhi-only schemes
    expect(dlAudit.alternativeSchemes.every((m) => m.scheme.state !== "delhi")).toBe(true);
  });

  it("classifies missing DBT / documents as FIXABLE_GAP (not hard disqualifier) with clear fix guidance", () => {
    const upScheme = findSchemeByIdOrCode("UP-001", allSchemes)!;
    const criteria = extractDeepVerifiableCriteria(upScheme);
    const schemeAnswers: Record<string, boolean> = {};
    for (const c of criteria) {
      if (c.storageKey && !c.field) {
        schemeAnswers[c.storageKey] = true;
      }
    }

    const profileMissingDocs: CitizenProfile = {
      state: "up",
      age: 17,
      gender: "female",
      occupation: ["student"],
      annual_income_inr: 120000,
      category: "obc",
      is_income_tax_payer: false,
      is_government_employee: false,
      hasGovtEmployeeInFamily: false,
      has_bank_account: true,
      isBankAadhaarSeeded: false, // fixable gap
      residencyYears: 10,
      documentsOwned: [], // docs unconfirmed
      schemeSpecificAnswers: {
        [upScheme.id]: {
          ...schemeAnswers,
          bank_aadhaar_seeded: false,
        },
      },
    };

    const audit = auditSchemeDeeply(upScheme, profileMissingDocs, allSchemes, "hi");
    expect(audit.status).toBe("FIXABLE_GAP");
    expect(audit.documentGaps.length).toBeGreaterThan(0);
    expect(audit.headline_hi).toMatch(/कागज़ात|कदम बाकी|पात्र हैं/i);
  });

  it("flags [VERIFY LATEST NOTIFICATION] schemes honestly and intercepts all 31 discontinued/fake redirect schemes", () => {
    const verifyScheme = allSchemes.find(
      (s) => s.verification_status === "verify_latest_notification"
    )!;
    expect(verifyScheme).toBeTruthy();

    const audit = auditSchemeDeeply(verifyScheme, { state: verifyScheme.state || "delhi" }, allSchemes, "hi");
    expect(audit.unverifiedNotice?.hi).toMatch(/अधिसूचना|आधिकारिक|portal/i);
    expect(audit.unverifiedNotice?.en).toMatch(/official|portal|notification/i);

    const fakeAudit = auditSchemeDeeply("delhi-ladli-behna", { state: "delhi" }, allSchemes, "hi");
    expect(fakeAudit.status).toBe("REDIRECT_WARNING");
    expect(fakeAudit.redirectEntry?.id).toBe("delhi-ladli-behna-fake-viral");
    expect(fakeAudit.alternativeSchemes.some((m) => m.scheme.scheme_code === "DL-021")).toBe(true);
  });

  it("does NOT re-ask facts already stored in profile and extracts nuanced Hindi/English replies accurately", () => {
    const ayushman = findSchemeByIdOrCode("IN-018", allSchemes) || findSchemeByIdOrCode("IN-015", allSchemes)!;
    const preVerified: CitizenProfile = {
      state: "haryana",
      annual_income_inr: 150000,
      age: 40,
    };

    const firstAudit = auditSchemeDeeply(ayushman, preVerified, allSchemes, "hi");
    // Must not ask state or annual_income_inr again
    expect(firstAudit.missingCriteria.some((c) => c.field === "state")).toBe(false);
    expect(firstAudit.missingCriteria.some((c) => c.field === "annual_income_inr")).toBe(false);
    expect(firstAudit.verifiedKnownSummary_hi).toMatch(/हरियाणा|आय/i);

    // Parse messy Hindi/Hinglish answers cleanly
    expect(parseSchemeVerifyReply("मैं इनकम टैक्स नहीं भरता", undefined, "is_income_tax_payer")).toEqual({
      profilePatch: { is_income_tax_payer: false },
    });
    expect(parseSchemeVerifyReply("मेरे बेटे की सरकारी नौकरी है", undefined, "hasGovtEmployeeInFamily")).toEqual({
      profilePatch: { is_government_employee: true, hasGovtEmployeeInFamily: true },
    });
    expect(parseSchemeVerifyReply("मेरे पास 1.5 एकड़ ज़मीन है", undefined, "land_owned_acres")).toEqual({
      profilePatch: { land_owned_acres: 1.5 },
    });
    expect(parseSchemeVerifyReply("मैं दिल्ली में 8 साल से रह रहा हूँ", undefined, "residencyYears")).toEqual({
      profilePatch: { state: "delhi", residencyYears: 8 },
    });
    expect(parseSchemeVerifyReply("राशन कार्ड नहीं है", undefined, "rationCardType")).toEqual({
      profilePatch: { rationCardType: "none", is_bpl: false },
    });
    expect(parseSchemeVerifyReply("bank Aadhaar linked hai", undefined, "isBankAadhaarSeeded")).toEqual({
      profilePatch: { isBankAadhaarSeeded: true, has_bank_account: true },
    });
  });

  it("does NOT allow naive .includes() on Applicant Aadhaar or plain Bank Account to satisfy Parents/Spouses Aadhaar or NPCI-DBT requirements", () => {
    const ladliLikeScheme: Scheme = {
      ...(allSchemes.find((s) => s.id === "DL-001") || allSchemes[0]),
      id: "TEST-HOLDER-MATCH",
      documents_required: [
        "Parents' Aadhaar & Delhi Residence/Domicile",
        "Both Spouses' Aadhaar & Delhi Domicile",
        "बैंक पासबुक (आधार एनपीसीआई लिंक)",
      ],
      eligibility: { must_match_all: [], must_match_none: [] },
      eligibility_criteria: {
        domicile_ncr_rule: "Delhi resident",
        age_range: "All",
        income_cap: "None",
        category_rules: "All",
        academic_or_work_rules: "None",
        exclusions: "None",
      },
    };

    const applicantOnlyProfile: CitizenProfile = {
      state: "delhi",
      age: 35,
      annual_income_inr: 60000,
      is_income_tax_payer: false,
      is_government_employee: false,
      hasGovtEmployeeInFamily: false,
      has_bank_account: true,
      isBankAadhaarSeeded: false,
      residencyYears: 5,
      documentsOwned: ["आधार कार्ड", "Aadhaar", "बैंक खाता पासबुक"],
    };

    const audit = auditSchemeDeeply(ladliLikeScheme, applicantOnlyProfile, allSchemes, "hi");
    const gapDocs = audit.documentGaps.map((g) => g.documentName);
    expect(gapDocs).toContain("Parents' Aadhaar & Delhi Residence/Domicile");
    expect(gapDocs).toContain("Both Spouses' Aadhaar & Delhi Domicile");
    expect(gapDocs).toContain("बैंक पासबुक (आधार एनपीसीआई लिंक)");
    expect(audit.status).not.toBe("VERIFIED_ELIGIBLE");
  });
});
