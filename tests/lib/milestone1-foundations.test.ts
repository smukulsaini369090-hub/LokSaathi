import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Milestone 1: Canonical Registries & Jurisdiction Foundations", () => {
  it("exposes typed jurisdiction registry helpers from lib/jurisdictions.ts", async () => {
    const mod = await import("@/lib/jurisdictions");
    expect(mod.ALL_JURISDICTION_IDS).toEqual(["delhi", "haryana", "up", "punjab", "central"]);
    expect(mod.STATE_JURISDICTION_IDS).toEqual(["delhi", "haryana", "up", "punjab"]);
    expect(mod.USER_STATE_IDS).toContain("other");
    expect(mod.NCR_SUB_REGION_IDS).toEqual(["delhi_nct", "haryana_ncr", "up_ncr"]);

    expect(mod.isValidSchemeJurisdiction("delhi")).toBe(true);
    expect(mod.isValidSchemeJurisdiction("central")).toBe(true);
    expect(mod.isValidSchemeJurisdiction("atlantis")).toBe(false);

    expect(mod.isValidUserState("other")).toBe(true);
    expect(mod.isValidUserState("central")).toBe(false);
    expect(mod.isValidNcrSubRegion("delhi_nct")).toBe(true);
    expect(mod.isValidNcrSubRegion("bad_region")).toBe(false);

    expect(mod.getJurisdictionDisplayName("up", "hi")).toBe("उत्तर प्रदेश");
    expect(mod.getJurisdictionDisplayName("other", "en")).toBe("Other State / Central");

    expect(mod.getStateChips("hi")).toEqual([
      "🏛️ दिल्ली (NCT)",
      "🏛️ उत्तर प्रदेश (UP)",
      "🌾 पंजाब (PB)",
      "🌾 हरियाणा (HR)",
      "🇮🇳 अन्य राज्य",
    ]);
    expect(mod.getNcrChips("en")).toEqual([
      "🏛️ Delhi (NCT)",
      "🌾 Haryana NCR (Gurugram/Faridabad)",
      "🏛️ UP NCR (Noida/Ghaziabad)",
    ]);

    expect(mod.isDelhiNCRAmbiguousFromRegistry("I live in Delhi NCR")).toBe(true);
    expect(mod.isDelhiNCRAmbiguousFromRegistry("Gurugram NCR")).toBe(false);
    expect(mod.detectStateFromText("Main Noida mein rehta hoon")).toBe("up");
    expect(mod.detectStateFromText("Ludhiana student")).toBe("punjab");
  });

  it("reads anti-dalal defaults, prompt interpolation, and TTS abbreviations from jurisdictions.json", async () => {
    const {
      getAntiDalalDefaults,
      interpolateSchemeSystemPrompt,
      expandTtsAbbreviationsHi,
    } = await import("@/lib/jurisdictions");

    expect(getAntiDalalDefaults("punjab").helpline).toBe("1100");
    expect(getAntiDalalDefaults("haryana").helpline).toBe("1800-180-2087");
    expect(getAntiDalalDefaults("central").helpline).toBe("14599");
    expect(getAntiDalalDefaults("unknown_state").helpline).toBe("14599");

    const rawPrompt = readFileSync(join(process.cwd(), "data/prompts/scheme-system.txt"), "utf-8");
    expect(rawPrompt).toContain("{{ALLOWED_USER_STATES}}");
    expect(rawPrompt).toContain("{{SAMPLE_STATE_CHIPS_HI}}");
    expect(rawPrompt).toContain("{{SAMPLE_STATE_CHIPS_EN}}");
    expect(rawPrompt).toContain("{{NCR_DISAMBIG_CHIPS_HI}}");

    const renderedPrompt = interpolateSchemeSystemPrompt(rawPrompt);
    expect(renderedPrompt).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
    expect(renderedPrompt).toContain('"delhi" | "haryana" | "up" | "punjab" | "other"');
    expect(renderedPrompt).toContain("उत्तर प्रदेश (UP)");

    const expanded = expandTtsAbbreviationsHi("UP, DL, HR और MP में आवेदन करें");
    expect(expanded).toContain("उत्तर प्रदेश");
    expect(expanded).toContain("दिल्ली");
    expect(expanded).toContain("हरियाणा");
    expect(expanded).toContain("मध्य प्रदेश");
  });

  it("keeps lib/document-labels.ts backed by data/document-labels.json and small", async () => {
    const { DOCUMENT_TRANSLATIONS_EN, translateDocumentName } = await import("@/lib/document-labels");
    const jsonRaw = JSON.parse(
      readFileSync(join(process.cwd(), "data/document-labels.json"), "utf-8")
    ) as { enMap: Record<string, string>; extraHiMap: Record<string, string> };

    expect(Object.keys(DOCUMENT_TRANSLATIONS_EN).length).toBe(Object.keys(jsonRaw.enMap).length);
    expect(translateDocumentName("आधार कार्ड", "en")).toBe("Aadhaar Card");
    expect(translateDocumentName("Income Certificate", "hi")).toBe("आय प्रमाण पत्र");

    const src = readFileSync(join(process.cwd(), "lib/document-labels.ts"), "utf-8");
    expect(src.length).toBeLessThan(6_000);
    expect(src).toContain("document-labels.json");
  });

  it("loads domain allowlist in security.ts and validates profile states dynamically", async () => {
    const { validateProfilePayload, isTrustedCivicUrl } = await import("@/lib/security");
    const allowlist = JSON.parse(
      readFileSync(join(process.cwd(), "data/domain-allowlist.json"), "utf-8")
    ) as { trustedSuffixes: string[]; verifiedNonGovHosts: string[] };

    expect(allowlist.trustedSuffixes).toContain(".gov.in");
    expect(allowlist.verifiedNonGovHosts).toContain("pgrkam.com");
    expect(allowlist.verifiedNonGovHosts).toContain("www.npci.org.in");

    expect(isTrustedCivicUrl("https://pmkisan.gov.in/")).toBe(true);
    expect(isTrustedCivicUrl("https://pgrkam.com/")).toBe(true);
    expect(isTrustedCivicUrl("https://evil-phish.example/")).toBe(false);

    const valid = validateProfilePayload({ state: "punjab", ncrSubRegion: "delhi_nct", age: 30 });
    expect(valid.state).toBe("punjab");
    expect(valid.ncrSubRegion).toBe("delhi_nct");

    const invalid = validateProfilePayload({ state: "mars", ncrSubRegion: "bad_ncr" });
    expect(invalid.state).toBeUndefined();
    expect(invalid.ncrSubRegion).toBeUndefined();
  });

  it("stores and validates optional preferred_jurisdiction in preferences.ts", async () => {
    const {
      getDefaultPreferences,
      getStoredPreferences,
      savePreferenceUpdate,
      PREFERENCES_STORAGE_KEY,
    } = await import("@/lib/preferences");

    expect((getDefaultPreferences() as unknown as Record<string, unknown>).preferred_jurisdiction).toBeUndefined();

    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    const updated = savePreferenceUpdate({ preferred_jurisdiction: "haryana" });
    expect(updated.preferred_jurisdiction).toBe("haryana");
    expect(getStoredPreferences().preferred_jurisdiction).toBe("haryana");

    const bad = savePreferenceUpdate({ preferred_jurisdiction: "not_a_state" as never });
    expect(bad.preferred_jurisdiction).toBeUndefined();
  });
});
