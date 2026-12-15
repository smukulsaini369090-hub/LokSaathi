import "fake-indexeddb/auto";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { Header, BottomNav } from "@/components/Navigation";
import { DeepVerifyHeaderCard } from "@/components/DeepVerifyHeaderCard";
import { DeepVerdictCard } from "@/components/DeepVerdictCard";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { SchemeCard } from "@/components/SchemeCard";
import { VoiceInterview } from "@/components/VoiceInterview";
import { detectTargetScheme } from "@/lib/eligibility-core";
import { runIntakeStateMachine } from "@/lib/intake-state-machine";
import { auditSchemeDeeply } from "@/lib/scheme-verifier";
import { clearAllSchemes, isSchemeSaved } from "@/lib/offline";
import type { Scheme } from "@/lib/scheme-types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/schemes",
}));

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

const scssScheme: Scheme = {
  id: "in-036-senior-citizens-savings-scheme-scss-up-to-30-lak",
  scheme_code: "IN-036",
  jurisdiction: "central",
  category: "Pensions & Seniors",
  name: {
    hi: "वरिष्ठ नागरिक बचत योजना (SCSS — ₹30 लाख तक जमा @ 8.2%)",
    en: "Senior Citizens' Savings Scheme (SCSS — Up to ₹30 Lakh Deposit @ 8.2%)",
  },
  benefit: {
    summary_hi: "तिमाही ब्याज 8.2% प्रति वर्ष",
    summary_en: "Quarterly 8.2% annual interest",
  },
  eligibility: {
    must_match_all: [
      { field: "age", operator: "gte", value: 60 },
      { field: "occupation", operator: "includes", value: ["senior_citizen", "retired"] },
    ],
    must_match_none: [],
  },
  eligibility_criteria: {
    domicile_ncr_rule: "All India resident citizens",
    age_range: "60+ years",
    income_cap: "No income ceiling",
    category_rules: "All categories",
    academic_or_work_rules: "Senior citizen or retiree",
    exclusions: "No overlapping benefit claim allowed",
  },
  documents_required: ["Aadhaar Card", "Bank Passbook (DBT / Aadhaar Linked)"],
  last_verified: "2026-12-01",
  source_url: "https://nsiindia.gov.in",
  apply_url: "https://nsiindia.gov.in",
  confidence: "verified",
  verification_status: "verify_latest_notification",
  verification_note: {
    hi: "नोट ([VERIFY LATEST NOTIFICATION]): वर्तमान 2026–27 नियम कृपया आधिकारिक पोर्टल पर सत्यापित करें।",
    en: "Notice ([VERIFY LATEST NOTIFICATION]): Always verify active 2026–27 slab on the official portal.",
  },
};

const taggedScheme: Scheme = {
  id: "dl-016-test-dak",
  scheme_code: "DL-016",
  jurisdiction: "delhi",
  state: "delhi",
  category: "Health",
  name: {
    hi: "दिल्ली आरोग्य कोष योजना",
    en: "Delhi Arogya Kosh Scheme [VERIFY LATEST NOTIFICATION]",
  },
  benefit: {
    summary_hi: "₹5 लाख तक निःशुल्क उपचार [VERIFY LATEST NOTIFICATION]",
    summary_en: "Free surgery up to ₹5 lakh [VERIFY LATEST NOTIFICATION]",
  },
  eligibility: {
    must_match_all: [
      { field: "state", operator: "eq", value: "delhi" },
      { field: "annual_income_inr", operator: "lte", value: 300000 },
    ],
    must_match_none: [],
  },
  eligibility_criteria: {
    domicile_ncr_rule: "Resident of Delhi for minimum 3 years",
    age_range: "All ages",
    income_cap: "Up to ₹3,00,000",
    category_rules: "All categories",
    academic_or_work_rules: "N/A",
    exclusions: "No overlapping benefit",
  },
  documents_required: ["Aadhaar Card", "Bank Passbook"],
  last_verified: "2026-12-01",
  source_url: "https://dgehs.delhi.gov.in/",
  apply_url: "https://dgehs.delhi.gov.in/",
  confidence: "needs-verification",
  verification_status: "verify_latest_notification",
  verification_note: {
    hi: "नोट ([VERIFY LATEST NOTIFICATION]): आधिकारिक पोर्टल पर विवरण सत्यापित करें।",
    en: "Notice ([VERIFY LATEST NOTIFICATION]): Verify circular on official portal.",
  },
};

describe("Citizen Walkthrough UX Hotfix Regression Suite", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await clearAllSchemes();
  });

  it("does NOT lock general intake onto SCSS when user selects 'वरिष्ठ नागरिक (Senior Citizen)' occupation", async () => {
    expect(detectTargetScheme("वरिष्ठ नागरिक (Senior Citizen)", [scssScheme, taggedScheme])).toBeNull();

    const stepRes = runIntakeStateMachine({
      userMessage: "वरिष्ठ नागरिक (Senior Citizen)",
      currentProfile: { state: "delhi", age: 64, gender: "male" },
      expectedField: "occupation",
      auditMode: "general",
      allSchemes: [scssScheme, taggedScheme],
      language: "hi",
    });

    expect(stepRes.target_scheme).toBeNull();
    expect(stepRes.next_question).not.toMatch(/बचत योजना|SCSS/i);

    global.fetch = vi.fn().mockRejectedValue(new Error("Offline")) as unknown as typeof fetch;
    const onComplete = vi.fn();

    render(
      <VoiceInterview
        language="hi"
        onProfileComplete={onComplete}
        allSchemes={[scssScheme, taggedScheme]}
      />
    );

    const input = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
    for (const msg of [
      "दिल्ली (NCT)",
      "64",
      "पुरुष (Male)",
      "वरिष्ठ नागरिक (Senior Citizen)",
    ]) {
      fireEvent.change(input, { target: { value: msg } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(screen.getAllByTestId("chat-user-message").some((el) => el.textContent?.includes(msg))).toBe(true));
    }

    // Wait for Show schemes now button and click it
    const showNowBtn = await screen.findByRole("button", { name: /अभी योजनाएं दिखाएं|Show schemes now/i });
    fireEvent.click(showNowBtn);
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
  });

  it("never mentions 'छात्रवृत्ति/scholarship' for generic non-scholarship overlapping benefit exclusions", () => {
    const audit = auditSchemeDeeply(
      scssScheme,
      { state: "delhi", age: 64, occupation: ["senior_citizen"] },
      [scssScheme, taggedScheme],
      "hi"
    );

    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain("छात्रवृत्ति");
    expect(serialized.toLowerCase()).not.toContain("scholarship");
  });

  it("strips raw [VERIFY LATEST NOTIFICATION] everywhere and translates document gaps into Hindi cleanly", () => {
    const audit = auditSchemeDeeply(
      taggedScheme,
      {
        state: "delhi",
        age: 64,
        annual_income_inr: 120000,
        residencyYears: 5,
        schemeSpecificAnswers: {
          [taggedScheme.id]: {
            no_overlapping_benefit: true,
          },
        },
      },
      [taggedScheme, scssScheme],
      "hi"
    );

    expect(JSON.stringify(audit)).not.toContain("[VERIFY LATEST NOTIFICATION]");
    expect(audit.documentGaps.map((d) => d.displayName_hi).join(" ")).toMatch(/आधार कार्ड/);
    expect(audit.documentGaps.map((d) => d.displayName_hi).join(" ")).toMatch(/बैंक पासबुक/);

    const { container: hContainer } = render(
      <DeepVerifyHeaderCard
        audit={audit}
        targetSchemeId={taggedScheme.id}
        language="hi"
        onExitAudit={vi.fn()}
      />
    );
    expect(hContainer.textContent).not.toContain("[VERIFY LATEST NOTIFICATION]");
    expect(hContainer.textContent).not.toMatch(/✅\s*✅|❓\s*❓|❌\s*❌|📄\s*📄/);

    const headerEl = screen.getByTestId("deep-verify-header");
    expect(headerEl.className).not.toMatch(/\bsticky\b/);

    const blockedAudit = auditSchemeDeeply(
      taggedScheme,
      { state: "delhi", age: 64, annual_income_inr: 900000 },
      [taggedScheme, scssScheme],
      "hi"
    );
    const { container: vContainer } = render(
      <LanguageProvider>
        <DeepVerdictCard
          audit={blockedAudit}
          language="hi"
          onVerifyAlternative={vi.fn()}
        />
        <SchemeCard
          language="hi"
          match={{
            scheme: taggedScheme,
            match_confidence: "high",
            match_reason_hi: "पात्र",
            match_reason_en: "Eligible",
            missing_fields: [],
          }}
        />
      </LanguageProvider>
    );

    expect(vContainer.textContent).not.toContain("[VERIFY LATEST NOTIFICATION]");
  });

  it("hides BottomNav on md+ desktop, includes Senior Citizen in EligibilityChecker, and lets users bookmark from SchemeDetailClient", async () => {
    render(
      <LanguageProvider>
        <Header />
        <BottomNav />
        <SchemeDetailClient scheme={taggedScheme} alternativeSchemes={[scssScheme]} />
      </LanguageProvider>
    );

    // BottomNav must carry md:hidden so it never floats on 1440px desktop
    const navs = screen.getAllByRole("navigation");
    const mobileBottomNav = navs.find((n) => n.className.includes("fixed bottom-0"));
    expect(mobileBottomNav).toBeDefined();
    expect(mobileBottomNav!.className).toContain("md:hidden");

    // Ensure EligibilityChecker editor is open (auto-open when profile empty) and confirm Senior Citizen occupation chip exists with >=44px target
    if (!screen.queryByRole("button", { name: /वरिष्ठ नागरिक|Senior Citizen/i })) {
      fireEvent.click(screen.getByRole("button", { name: /विवरण बदलें|Edit details/i }));
    }
    const seniorChip = screen.getByRole("button", { name: /वरिष्ठ नागरिक|Senior Citizen/i });
    expect(seniorChip.className).toContain("min-h-[44px]");

    // SchemeDetailClient exposes an accessible Save Offline button and persists to IndexedDB
    const saveDetailBtn = screen.getByRole("button", { name: /ऑफ़लाइन सहेजें|Save Offline/i });
    expect(saveDetailBtn.className).toContain("min-h-[44px]");
    fireEvent.click(saveDetailBtn);
    await waitFor(async () => {
      expect(await isSchemeSaved(taggedScheme.id)).toBe(true);
    });
  });
});
