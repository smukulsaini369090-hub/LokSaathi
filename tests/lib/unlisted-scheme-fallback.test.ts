import { describe, it, expect, beforeAll } from "vitest";
import { loadAllSchemes } from "@/lib/schemes-loader";
import type { Scheme } from "@/lib/scheme-types";

describe("Unlisted Scheme Deterministic Fallback Engine (Upgrade A)", () => {
  let allSchemes: Scheme[] = [];

  beforeAll(() => {
    allSchemes = loadAllSchemes();
  });

  it("detects unlisted scheme queries in Hindi, English & Hinglish with zero hallucination", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const queries: Array<{ msg: string; lang: "hi" | "en"; expectedTopicHint?: string }> = [
      { msg: "Ladki Bahin Yojana महाराष्ट्र", lang: "hi" },
      { msg: "Kalia Yojana Odisha ke baare mein batao", lang: "hi" },
      { msg: "Mukhyamantri Maiya Samman Yojana", lang: "hi" },
      { msg: "XYZ Yojana ke baare mein batao", lang: "hi" },
      { msg: "Tell me about Griha Lakshmi Scheme Karnataka", lang: "en" },
      { msg: "Am I eligible for Subhadra Yojana?", lang: "en" },
    ];

    for (const { msg, lang } of queries) {
      const out = runIntakeStateMachine({
        userMessage: msg,
        currentProfile: {},
        allSchemes,
        language: lang,
      });

      expect(out.is_profile_complete).toBe(false);
      expect(out.target_scheme).toBeNull();
      expect(out.eligibility_audit).toBeNull();
      expect(out.deep_audit ?? null).toBeNull();
      expect(out.unlisted_scheme).toBeTruthy();
      expect(out.unlisted_scheme?.officialPortalUrl).toBe("https://www.myscheme.gov.in/");
      expect(out.unlisted_scheme?.alternatives.length).toBeGreaterThanOrEqual(2);
      expect(out.unlisted_scheme?.alternatives.length).toBeLessThanOrEqual(3);
      expect(out.next_question).toMatch(/myscheme\.gov\.in|वेरिफाइड डेटाबेस|not yet in LokSaathi/i);
    }
  });

  it("prioritizes Central pan-India alternatives for external-state queries and state+central when user state is set", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const externalOut = runIntakeStateMachine({
      userMessage: "Kalia Yojana Odisha ke baare mein batao",
      currentProfile: {},
      allSchemes,
      language: "en",
    });
    const externalAlts = externalOut.unlisted_scheme?.alternatives || [];
    expect(externalAlts.length).toBeGreaterThanOrEqual(2);
    expect(
      externalAlts.every((a) => (a.jurisdiction || a.state || "central") === "central")
    ).toBe(true);

    const upFarmerOut = runIntakeStateMachine({
      userMessage: "Kalia Yojana ke baare mein batao",
      currentProfile: { state: "up", occupation: ["farmer"] },
      allSchemes,
      language: "hi",
    });
    const upAlts = upFarmerOut.unlisted_scheme?.alternatives || [];
    expect(upAlts.length).toBeGreaterThanOrEqual(2);
    expect(
      upAlts.every((a) => {
        const j = (a.jurisdiction || a.state || "central").toLowerCase();
        return j === "up" || j === "central";
      })
    ).toBe(true);
  });

  it("NEVER false-triggers on existing 519 schemes, 31 redirects, generic discovery, or intake turns", async () => {
    const { runIntakeStateMachine } = await import("@/lib/intake-state-machine");

    const nonUnlistedInputs = [
      { msg: "PM-KISAN के लाभ व दस्तावेज़", expectedTargetId: "pm-kisan" },
      { msg: "क्या मैं पीएम किसान योजना के लिए पात्र हूँ?", expectedTargetId: "pm-kisan" },
      { msg: "Ayushman Bharat Yojana ke documents batao", expectedTargetId: "ayushman-bharat" },
      { msg: "Ladli Behna Delhi form kaise bharein", expectRedirect: true },
      { msg: "UP में किसानों की योजनाएं बताओ" },
      { msg: "What schemes are available for women?" },
      { msg: "लोकसाथी क्या है और क्या यह फ्री है?" },
      { msg: "22" },
      { msg: "उत्तर प्रदेश" },
      { msg: "अन्य राज्य / केवल केंद्र" },
      { msg: "मैं महाराष्ट्र से हूँ" },
      { msg: "मैं 40 साल का किसान हूँ" },
      { msg: "OBC" },
    ];

    for (const item of nonUnlistedInputs) {
      const out = runIntakeStateMachine({
        userMessage: item.msg,
        currentProfile: item.msg === "22" ? { state: "up" } : {},
        allSchemes,
        language: "hi",
        expectedField: item.msg === "22" ? "age" : undefined,
      });

      expect(out.unlisted_scheme ?? null).toBeNull();
      if (item.expectedTargetId) {
        expect(out.target_scheme?.id).toBe(item.expectedTargetId);
      }
      if (item.expectRedirect) {
        expect(out.scheme_redirect).toBeTruthy();
      }
    }
  });
});
