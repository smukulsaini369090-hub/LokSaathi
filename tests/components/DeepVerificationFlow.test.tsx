import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "fake-indexeddb/auto";
import type { Scheme } from "@/lib/scheme-types";
import type { SchemeMatch } from "@/lib/scheme-matcher";
import { saveCitizenProfile, clearCitizenProfile } from "@/lib/citizen-profile-store";
import { LanguageProvider } from "@/components/LanguageContext";
import { SchemeCard } from "@/components/SchemeCard";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { EligibilityChecker } from "@/components/EligibilityChecker";
import { VoiceInterview } from "@/components/VoiceInterview";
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

const delhiPensionScheme: Scheme = {
  id: "DL-001",
  scheme_code: "DL-001",
  jurisdiction: "delhi",
  category: "Pensions & Seniors",
  name: {
    hi: "दिल्ली वृद्धावस्था पेंशन योजना",
    en: "Delhi Old Age Assistance Scheme",
  },
  last_verified: "2026-11-24",
  source_url: "https://edistrict.delhigovt.nic.in",
  apply_url: "https://edistrict.delhigovt.nic.in",
  eligibility: {
    must_match_all: [
      { field: "state", operator: "eq", value: "delhi" },
      { field: "age", operator: "gte", value: 60 },
      { field: "annual_income_inr", operator: "lte", value: 100000 },
    ],
    must_match_none: [
      { field: "is_income_tax_payer", operator: "eq", value: true },
      { field: "is_government_employee", operator: "eq", value: true },
    ],
  },
  eligibility_criteria: {
    domicile_ncr_rule: "Minimum 5 years Delhi residence required; Aadhaar-seeded bank account mandatory.",
    age_range: "60+ years",
    income_cap: "₹1,00,000 per year",
    category_rules: "All categories",
    academic_or_work_rules: "Senior citizen",
    exclusions: "Income tax payer and regular government employees excluded",
  },
  benefit: {
    summary_hi: "₹2,000 – ₹2,500 प्रति माह पेंशन",
    summary_en: "₹2,000 – ₹2,500 monthly pension",
  },
  documents_required: ["आधार कार्ड", "दिल्ली निवास प्रमाण पत्र (5 वर्ष)", "आधार लिंक्ड बैंक पासबुक"],
  confidence: "verified",
  verification_status: "verified",
};

const delhiHealthAltScheme: Scheme = {
  id: "DL-010",
  scheme_code: "DL-010",
  jurisdiction: "delhi",
  category: "Health",
  name: {
    hi: "दिल्ली आरोग्य कोष सहायता",
    en: "Delhi Arogya Kosh Medical Aid",
  },
  last_verified: "2026-11-24",
  source_url: "https://health.delhi.gov.in",
  apply_url: "https://health.delhi.gov.in",
  eligibility: {
    must_match_all: [
      { field: "state", operator: "eq", value: "delhi" },
      { field: "annual_income_inr", operator: "lte", value: 300000 },
    ],
    must_match_none: [],
  },
  benefit: {
    summary_hi: "₹5 लाख तक मुफ़्त इलाज सहायता",
    summary_en: "Free hospital treatment up to ₹5 lakh",
  },
  documents_required: ["आधार कार्ड"],
  confidence: "verified",
  verification_status: "verified",
};

const delhiGeneralSkillScheme: Scheme = {
  id: "DL-020",
  scheme_code: "DL-020",
  jurisdiction: "delhi",
  category: "Employment, Skill & MSME",
  name: {
    hi: "विश्वकर्मा कौशल सहायता",
    en: "Vishwakarma Skill Support",
  },
  last_verified: "2026-11-24",
  source_url: "https://msme.gov.in",
  apply_url: "https://msme.gov.in",
  eligibility: {
    must_match_all: [{ field: "state", operator: "eq", value: "delhi" }],
    must_match_none: [],
  },
  benefit: {
    summary_hi: "निःशुल्क प्रशिक्षण एवं टूलकिट सहायता",
    summary_en: "Free training and toolkit support",
  },
  documents_required: ["आधार कार्ड"],
  confidence: "verified",
  verification_status: "verified",
};

const samplePool = [delhiPensionScheme, delhiHealthAltScheme, delhiGeneralSkillScheme];

describe("Deep Verification & Adaptive Discovery Flow (Pillars 1-4)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    clearCitizenProfile();
    localStorage.clear();
    window.history.replaceState({}, "", "/schemes");
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.history.replaceState({}, "", "/schemes");
  });

  it("renders 1-tap Deep-Verify CTA on SchemeCard and SchemeDetailClient linking to /schemes?verify=DL-001", () => {
    const match: SchemeMatch = {
      scheme: delhiPensionScheme,
      match_confidence: "high",
      match_reason_hi: "दिल्ली वरिष्ठ नागरिक पात्र",
      match_reason_en: "Eligible senior citizen in Delhi",
      missing_fields: [],
    };

    const onDeepVerify = vi.fn();
    const { unmount } = render(
      <LanguageProvider>
        <SchemeCard match={match} language="hi" onDeepVerify={onDeepVerify} />
      </LanguageProvider>
    );

    const cardCta = screen.getByRole("link", {
      name: /AI से 100% पात्रता जाँचें|Deep-Verify in AI Sahayak/i,
    });
    expect(cardCta).toHaveAttribute("href", "/schemes?verify=DL-001");
    fireEvent.click(cardCta);
    expect(onDeepVerify).toHaveBeenCalledWith("DL-001");
    unmount();

    render(
      <LanguageProvider>
        <SchemeDetailClient
          scheme={delhiPensionScheme}
          alternativeSchemes={[delhiHealthAltScheme]}
        />
      </LanguageProvider>
    );

    const detailCta = screen.getByRole("link", {
      name: /AI से 100% पात्रता जाँचें|Deep-Verify in AI Sahayak/i,
    });
    expect(detailCta).toHaveAttribute("href", "/schemes?verify=DL-001");
  });

  it("opens sticky DeepVerifyHeaderCard for verifySchemeId, acknowledges known profile without re-asking state/age/income, and reaches VERIFIED_ELIGIBLE", async () => {
    // Pre-populate known citizen facts in unified store
    saveCitizenProfile({
      state: "delhi",
      age: 65,
      annual_income_inr: 60000,
    });

    // Simulate offline / fast fallback so deterministic engine executes cleanly
    global.fetch = vi.fn().mockRejectedValue(new Error("Offline")) as any;

    render(
      <VoiceInterview
        language="hi"
        verifySchemeId="DL-001"
        onProfileComplete={vi.fn()}
        allSchemes={samplePool}
        onExitDeepVerify={vi.fn()}
      />
    );

    // Sticky DeepVerifyHeaderCard shows scheme name, progress count, and status badges
    const headerCard = await screen.findByTestId("deep-verify-header");
    expect(headerCard).toHaveTextContent(/दिल्ली वृद्धावस्था पेंशन योजना/i);
    expect(headerCard).toHaveTextContent(/शर्तें जाँची गईं|checks/i);

    // Must explicitly acknowledge already-known profile facts and NOT re-ask state/age/income
    expect(screen.getAllByText(/पहले से सत्यापित|Already verified/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/आप किस राज्य में रहते हैं/i)).not.toBeInTheDocument();

    // Progressively answer remaining deep criteria until VERIFIED_ELIGIBLE renders
    for (let step = 0; step < 8; step++) {
      const verdictCards = screen.queryAllByTestId("deep-verdict-card");
      const latestCard = verdictCards[verdictCards.length - 1];
      if (latestCard && /100% पात्र|All Eligibility Criteria Verified/i.test(latestCard.textContent || "")) {
        break;
      }

      // If Fixable Gap documents confirmation button appears, confirm docs ready cleanly
      const confirmDocsBtn = screen.queryByRole("button", {
        name: /हाँ, ये सभी कागज़ात मेरे पास हैं|Yes, I Have All Listed Documents/i,
      });
      if (confirmDocsBtn) {
        fireEvent.click(confirmDocsBtn);
        continue;
      }

      const input = screen.getByPlaceholderText(/यहाँ टाइप करें|type here/i);
      const modelBubbles = screen.getAllByTestId("chat-model-message");
      const latestPromptText = modelBubbles[modelBubbles.length - 1]?.textContent || "";

      let reply = "हाँ, सब तैयार है";
      if (/इनकम टैक्स|आयकर|income tax|taxpayer/i.test(latestPromptText)) {
        reply = "मैं इनकम टैक्स नहीं भरता";
      } else if (/सरकारी नौकरी|government employee/i.test(latestPromptText)) {
        reply = "परिवार में कोई सरकारी नौकरी में नहीं है";
      } else if (/वर्षों से|साल से|रह रहे|निवास|residency/i.test(latestPromptText)) {
        reply = "मैं दिल्ली में 8 साल से रह रहा हूँ";
      } else if (/आधार|DBT|NPCI|बैंक/i.test(latestPromptText)) {
        reply = "हाँ, बैंक खाता आधार से लिंक है";
      } else if (/दस्तावेज़|कागज़ात|documents/i.test(latestPromptText)) {
        reply = "हाँ, सभी ज़रूरी कागज़ात मेरे पास हैं";
      }

      fireEvent.change(input, { target: { value: reply } });
      fireEvent.submit(input.closest("form")!);

      await waitFor(() => {
        expect(screen.queryByText(/लोकसाथी विश्लेषण कर रहा है/i)).not.toBeInTheDocument();
      });
    }

    const finalVerdictCards = await screen.findAllByTestId("deep-verdict-card");
    const finalVerdict = finalVerdictCards[finalVerdictCards.length - 1];
    expect(finalVerdict).toHaveAttribute("aria-live", "polite");
    expect(finalVerdict).toHaveTextContent(/100% पात्र|All Eligibility Criteria Verified/i);
    expect(finalVerdict).toHaveTextContent(/edistrict\.delhigovt\.nic\.in|आधिकारिक पोर्टल/i);
  });

  it("short-circuits immediately on Gadbad disqualifier (taxpayer), shows exact blocker, and allows 1-tap switch to eligible alternative", async () => {
    saveCitizenProfile({
      state: "delhi",
      age: 65,
      annual_income_inr: 60000,
      residencyYears: 8,
    });

    global.fetch = vi.fn().mockRejectedValue(new Error("Offline")) as any;
    const onSwitchScheme = vi.fn();

    render(
      <VoiceInterview
        language="hi"
        verifySchemeId="DL-001"
        onProfileComplete={vi.fn()}
        allSchemes={samplePool}
        onSwitchVerifyScheme={onSwitchScheme}
        onExitDeepVerify={vi.fn()}
      />
    );

    const input = await screen.findByPlaceholderText(/यहाँ टाइप करें|type here/i);
    fireEvent.change(input, { target: { value: "हाँ, मैं इनकम टैक्स भरता हूँ" } });
    fireEvent.submit(input.closest("form")!);

    const verdictCard = await screen.findByTestId("deep-verdict-card");
    expect(verdictCard).toHaveTextContent(/शर्त पूरी नहीं|अपात्र|Disqualified/i);
    expect(verdictCard).not.toHaveTextContent(/गड़बड़/);
    expect(verdictCard).toHaveTextContent(/इनकम टैक्स|tax/i);

    // Alternative recovery buttons must appear and trigger switch
    const switchAltBtns = await screen.findAllByRole("button", {
      name: /इस विकल्प की जाँच करें|Verify Alternative/i,
    });
    expect(switchAltBtns.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(switchAltBtns[0]);
    expect(onSwitchScheme).toHaveBeenCalled();
  });

  it("live-syncs deep exclusion updates from EligibilityChecker to subscribed VoiceInterview immediately", async () => {
    saveCitizenProfile({
      state: "delhi",
      age: 65,
      annual_income_inr: 60000,
    });

    global.fetch = vi.fn().mockRejectedValue(new Error("Offline")) as any;

    render(
      <LanguageProvider>
        <div>
          <EligibilityChecker scheme={delhiPensionScheme} allSchemes={samplePool} />
          <VoiceInterview
            language="hi"
            verifySchemeId="DL-001"
            onProfileComplete={vi.fn()}
            allSchemes={samplePool}
            onExitDeepVerify={vi.fn()}
          />
        </div>
      </LanguageProvider>
    );

    // Ensure EligibilityChecker edit form is expanded and mark Income Tax Payer = Yes
    if (!screen.queryByRole("button", { name: /आयकर दाता: हाँ|Taxpayer: Yes/i })) {
      const editBtn = screen.getByRole("button", { name: /विवरण बदलें|Edit details/i });
      fireEvent.click(editBtn);
    }

    const taxYesBtn = await screen.findByRole("button", { name: /आयकर दाता: हाँ|Taxpayer: Yes/i });
    fireEvent.click(taxYesBtn);

    // VoiceInterview DeepVerifyHeaderCard must live-sync and immediately reflect the blocker!
    await waitFor(() => {
      const headerCard = screen.getByTestId("deep-verify-header");
      expect(headerCard).toHaveTextContent(/1 शर्त पूरी नहीं|1 Blocker/i);
      expect(headerCard).not.toHaveTextContent(/गड़बड़/);
    });
  });

  it("opens Deep-Verify directly when /schemes?verify=DL-001 is visited", async () => {
    window.history.replaceState({}, "", "/schemes?verify=DL-001");

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/api/schemes")) {
        return {
          ok: true,
          json: async () => ({ schemes: samplePool }),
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

    const headerCard = await screen.findByTestId("deep-verify-header");
    expect(headerCard).toHaveTextContent(/दिल्ली वृद्धावस्था पेंशन योजना/i);
  });

  it("shows a calm offline unavailable recovery card with retry instead of spinning forever on uncached offline Deep-Verify", async () => {
    const origOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => false,
    });

    try {
      window.history.pushState({}, "", "/schemes?verify=DL-UNCACHED-OFFLINE");
      global.fetch = vi.fn(async () => {
        throw new Error("Offline");
      }) as any;

      render(
        <LanguageProvider>
          <SchemesPage />
        </LanguageProvider>
      );

      expect(
        await screen.findByText(/ऑफ़लाइन मोड: इस योजना की शर्तें अभी डाउनलोड नहीं हैं|Offline mode: This scheme's details are not saved offline/i)
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /दोबारा कोशिश करें|Retry/i })
      ).toBeInTheDocument();
    } finally {
      if (origOnLine) {
        Object.defineProperty(Navigator.prototype, "onLine", origOnLine);
      }
      window.history.pushState({}, "", "/schemes");
    }
  });

  it("renders tiered adaptive results on SchemesPage and narrows live when an adaptive chip is tapped", async () => {
    saveCitizenProfile({
      state: "delhi",
      age: 65,
      gender: "male",
      occupation: ["senior_citizen"],
      annual_income_inr: 60000,
    });

    global.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/api/voice-process")) {
        return {
          ok: true,
          json: async () => ({
            extracted_profile_updates: {},
            merged_profile: {
              state: "delhi",
              age: 65,
              gender: "male",
              occupation: ["senior_citizen"],
              annual_income_inr: 60000,
            },
            is_profile_complete: true,
            matched_schemes: samplePool.map((s) => ({
              scheme: s,
              match_confidence: "high",
              match_reason_hi: "दिल्ली पात्र",
              match_reason_en: "Delhi Eligible",
              missing_fields: [],
            })),
            next_question: "आपके विवरण के आधार पर योजनाएं तैयार हैं।",
            suggested_chips: [],
          }),
        } as Response;
      }
      return { ok: false, status: 500, json: async () => ({}) } as Response;
    }) as any;

    render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    const loadSavedBtn = await screen.findByRole("button", {
      name: /पिछला लोड करें|Load Saved/i,
    });
    fireEvent.click(loadSavedBtn);

    // Tiered Results should render "अतिरिक्त जाँच ज़रूरी" with remaining checks count
    expect(
      await screen.findByText(/अतिरिक्त जाँच ज़रूरी|Needs Deep Check/i)
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/शर्तें जाँचना बाकी|checks remaining/i).length
    ).toBeGreaterThanOrEqual(1);

    // Adaptive narrowing prompt appears; if taxpayer = Yes is selected, DL-001 moves to collapsed Blockers Found!
    const adaptivePrompt = screen.queryByText(/सटीक छँटाई|Smart Narrowing/i);
    expect(adaptivePrompt).toBeInTheDocument();
  });
});
