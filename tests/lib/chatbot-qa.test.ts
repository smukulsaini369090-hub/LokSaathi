import { describe, it, expect, beforeAll } from "vitest";
import { loadAllSchemes } from "@/lib/schemes-loader";
import type { Scheme } from "@/lib/scheme-types";

describe("LokSaathi Universal Bullet-Point Q&A Engine (lib/chatbot-qa.ts + intake-state-machine)", () => {
  let allSchemes: Scheme[] = [];

  beforeAll(() => {
    allSchemes = loadAllSchemes();
  });

  it("answers every core LokSaathi application question cleanly in crisp bullet points (hi + en) with zero extra filler", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const queriesHi = [
      "लोकसाथी क्या है और क्या यह फ्री है?",
      "क्या मेरा आधार कार्ड या बैंक नंबर आपके सर्वर पर सेव होता है? प्राइवेसी कैसी है?",
      "दस्तावेज़ स्कैनर कैसे इस्तेमाल करें?",
      "बिना इंटरनेट के ऑफ़लाइन योजनाएं कैसे देखें?",
      "माइक से बोलकर कैसे लिखें और सुनें बटन क्या करता है?",
      "अगर कोई दलाल या एजेंट पैसे मांगे तो क्या करें? हेल्पलाइन नंबर क्या है?",
      "अपनी खुद की Gemini API key कहाँ डालनी है और डेटा डिलीट कैसे करें?",
    ];

    for (const q of queriesHi) {
      const out = runIntakeStateMachine({
        userMessage: q,
        currentProfile: {},
        allSchemes,
        language: "hi",
      });

      expect(out.is_profile_complete).toBe(false);
      const lines = out.next_question
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);

      expect(lines.length).toBeGreaterThanOrEqual(2);
      expect(lines.length).toBeLessThanOrEqual(6);
      // Every line in a Q&A response must be a clean bullet point with no extra paragraph filler
      for (const line of lines) {
        expect(line).toMatch(/^•\s+/);
      }
      expect(out.next_question).not.toMatch(/आप किस राज्य में रहते हैं/);
    }

    const enOut = runIntakeStateMachine({
      userMessage: "How does LokSaathi protect my Aadhaar privacy and work offline?",
      currentProfile: {},
      allSchemes,
      language: "en",
    });
    const enLines = enOut.next_question
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(enLines.length).toBeGreaterThanOrEqual(2);
    for (const line of enLines) {
      expect(line).toMatch(/^•\s+/);
    }
    expect(enOut.next_question).toMatch(/DPDP|Aadhaar|server|privacy|offline/i);
  });

  it("answers informational scheme questions (benefit, documents, apply steps) in pure bullet points", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const res = runIntakeStateMachine({
      userMessage: "पीएम किसान योजना में कितने पैसे मिलते हैं और कौन से दस्तावेज़ लगते हैं?",
      currentProfile: {},
      allSchemes,
      language: "hi",
    });

    const lines = res.next_question
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) {
      expect(line).toMatch(/^•\s+/);
    }
    expect(res.next_question).toMatch(/6,000|₹6000|किसान/i);
    expect(res.next_question).toMatch(/आधार|बैंक|दस्तावेज़/i);
    expect(res.is_profile_complete).toBe(false);
  });

  it("answers state/category scheme discovery questions in clean bullet points", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const res = runIntakeStateMachine({
      userMessage: "What government schemes are available for farmers in UP?",
      currentProfile: {},
      allSchemes,
      language: "en",
    });

    const lines = res.next_question
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(line).toMatch(/^•\s+/);
    }
    expect(res.is_profile_complete).toBe(false);
  });

  it("handles out-of-scope non-LokSaathi questions politely in 2-3 bullets without hallucinating", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const res = runIntakeStateMachine({
      userMessage: "Today cricket match score aur weather forecast batao",
      currentProfile: {},
      allSchemes,
      language: "hi",
    });

    const lines = res.next_question
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(4);
    for (const line of lines) {
      expect(line).toMatch(/^•\s+/);
    }
    expect(res.next_question).toMatch(/लोकसाथी|सरकारी योजनाओं/i);
  });

  it("NEVER hijacks progressive intake or personal eligibility checks", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    // Routine intake turn must continue step-by-step intake
    const intakeTurn = runIntakeStateMachine({
      userMessage: "उत्तर प्रदेश",
      currentProfile: {},
      allSchemes,
      language: "hi",
    });
    expect(intakeTurn.merged_profile.state).toBe("up");
    expect(intakeTurn.expected_field).toBe("age");

    // Personal eligibility question must still run eligibility verification
    const eligTurn = runIntakeStateMachine({
      userMessage: "क्या मैं पीएम किसान योजना के लिए पात्र हूँ?",
      currentProfile: {},
      allSchemes,
      language: "hi",
    });
    expect(eligTurn.target_scheme?.id).toBe("pm-kisan");
    expect(eligTurn.eligibility_audit?.verdict).toBe("needs_more_info");
  });

  it("handles casual Hinglish app questions & does not misclassify 'apply offline for scheme' as app-offline PWA help", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const hinglishQueries = [
      "bhai data delete kaise kare aur aadhar safe hai kya?",
      "scanner kaise chalaye aur form kaise bhare?",
      "bina net ke saved scheme kahan dikhegi?",
    ];
    for (const q of hinglishQueries) {
      const out = runIntakeStateMachine({
        userMessage: q,
        currentProfile: {},
        allSchemes,
        language: "hi",
      });
      const lines = out.next_question.split("\n").filter((l) => l.trim());
      expect(lines.length).toBeGreaterThanOrEqual(2);
      for (const l of lines) {
        expect(l.trim()).toMatch(/^•\s+/);
      }
    }

    const schemeOfflineApply = runIntakeStateMachine({
      userMessage: "PM-KISAN offline apply kaise karein?",
      currentProfile: {},
      allSchemes,
      language: "hi",
    });
    expect(schemeOfflineApply.target_scheme?.id).toBe("pm-kisan");
    expect(schemeOfflineApply.next_question).toMatch(/PM-KISAN|किसान|दस्तावेज़/i);
  });
});
