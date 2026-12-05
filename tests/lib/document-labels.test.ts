import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect } from "vitest";
import { DOCUMENT_TRANSLATIONS_EN, translateDocumentName } from "@/lib/document-labels";
import {
  DOCUMENT_TRANSLATIONS_EN as GUIDE_TRANSLATIONS_EN,
  translateDocumentName as guideTranslateDocumentName,
} from "@/lib/document-guides";

describe("Lightweight Document Labels Module (lib/document-labels.ts)", () => {
  it("translates Hindi and English document names identically to lib/document-guides re-exports", () => {
    const samples = [
      "आधार कार्ड",
      "आय प्रमाण पत्र",
      "भूमि के दस्तावेज (खतौनी/जमाबंदी)",
      "Aadhaar Card",
      "Income Certificate",
      "बैंक खाता पासबुक",
    ];

    for (const s of samples) {
      expect(translateDocumentName(s, "hi")).toBe(guideTranslateDocumentName(s, "hi"));
      expect(translateDocumentName(s, "en")).toBe(guideTranslateDocumentName(s, "en"));
    }
    expect(translateDocumentName("आधार कार्ड", "en")).toBe("Aadhaar Card");
    expect(DOCUMENT_TRANSLATIONS_EN).toEqual(GUIDE_TRANSLATIONS_EN);
  });

  it("stays free of heavy step-by-step guide registries and is used by SchemeCard", () => {
    const labelsSrc = readFileSync(join(process.cwd(), "lib/document-labels.ts"), "utf-8");
    expect(labelsSrc).not.toContain("INCOME_GUIDES");
    expect(labelsSrc).not.toContain("getDocumentGuide");
    expect(labelsSrc.length).toBeLessThan(35_000);

    const schemeCardSrc = readFileSync(join(process.cwd(), "components/SchemeCard.tsx"), "utf-8");
    expect(schemeCardSrc).toContain("@/lib/document-labels");
    expect(schemeCardSrc).not.toContain("@/lib/document-guides");
  });
});
